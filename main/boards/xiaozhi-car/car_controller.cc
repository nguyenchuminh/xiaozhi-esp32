#include "car_controller.h"

#include <esp_log.h>
#include <esp_timer.h>

#include <algorithm>
#include <string>
#include <utility>

#include "application.h"
#include "board.h"
#include "config.h"
#include "display.h"
#include "mcp_server.h"
#include "settings.h"

#define TAG "CarController"

namespace {

constexpr int kTickMs = 20;
constexpr int kQueueLength = 8;
constexpr int kSpeedRampPerTick = 10;  // 0 -> 100% in 200 ms, limits inrush current
constexpr int kServoStepPerTick = 3;   // ~150 deg/s
constexpr int kMinMoveSpeed = 30;      // below this most toy gear motors stall

constexpr ledc_timer_bit_t kMotorResolution = LEDC_TIMER_10_BIT;
constexpr uint32_t kMotorDutyMax = (1u << 10) - 1;
constexpr ledc_timer_bit_t kServoResolution = LEDC_TIMER_13_BIT;
constexpr uint32_t kServoPeriodUs = 20000;
constexpr const char* kSettingsNs = "car";
constexpr const char* kInvertKeys[] = {"inv_left", "inv_right", "inv_rear"};
constexpr const char* kWheelNames[] = {"left", "right", "rear"};

int64_t NowUs() { return esp_timer_get_time(); }

int StepToward(int current, int target, int step) {
    if (current < target) {
        return std::min(current + step, target);
    }
    return std::max(current - step, target);
}

void ConfigureTimer(ledc_timer_t timer, ledc_timer_bit_t resolution, uint32_t freq_hz) {
    ledc_timer_config_t cfg = {};
    cfg.speed_mode = LEDC_LOW_SPEED_MODE;
    cfg.duty_resolution = resolution;
    cfg.timer_num = timer;
    cfg.freq_hz = freq_hz;
    cfg.clk_cfg = LEDC_AUTO_CLK;
    ESP_ERROR_CHECK(ledc_timer_config(&cfg));
}

void ConfigureChannel(gpio_num_t pin, ledc_channel_t channel, ledc_timer_t timer) {
    ledc_channel_config_t cfg = {};
    cfg.gpio_num = pin;
    cfg.speed_mode = LEDC_LOW_SPEED_MODE;
    cfg.channel = channel;
    cfg.intr_type = LEDC_INTR_DISABLE;
    cfg.timer_sel = timer;
    cfg.duty = 0;
    cfg.hpoint = 0;
    ESP_ERROR_CHECK(ledc_channel_config(&cfg));
}

}  // namespace

// ---------------------------------------------------------------------------
// CarMotor

CarMotor::CarMotor(gpio_num_t pin_a, gpio_num_t pin_b, ledc_channel_t channel)
    : pin_b_(pin_b), channel_(channel) {
    ConfigureTimer(CAR_MOTOR_LEDC_TIMER, kMotorResolution, CAR_MOTOR_PWM_FREQ_HZ);
    ConfigureChannel(pin_a, channel_, CAR_MOTOR_LEDC_TIMER);

    gpio_config_t io = {};
    io.pin_bit_mask = 1ULL << pin_b_;
    io.mode = GPIO_MODE_OUTPUT;
    ESP_ERROR_CHECK(gpio_config(&io));
    gpio_set_level(pin_b_, 0);
}

void CarMotor::WriteDuty(int percent) {
    uint32_t duty = kMotorDutyMax * static_cast<uint32_t>(percent) / 100;
    ledc_set_duty(LEDC_LOW_SPEED_MODE, channel_, duty);
    ledc_update_duty(LEDC_LOW_SPEED_MODE, channel_);
}

void CarMotor::SetSpeed(int speed) {
    speed = std::clamp(speed, -100, 100);
    if (speed == speed_) {
        return;
    }
    bool reversing = (speed < 0) != (speed_ < 0);
    if (reversing) {
        // Pass through coast (A=0, B=0) so the bridge never sees a hard reversal.
        WriteDuty(0);
        gpio_set_level(pin_b_, 0);
    }
    if (speed >= 0) {
        // A=PWM, B=0: forward while A is high, coast while low.
        gpio_set_level(pin_b_, 0);
        WriteDuty(speed);
    } else {
        // B=1, A=inverted PWM: reverse while A is low, brake while high.
        gpio_set_level(pin_b_, 1);
        WriteDuty(100 + speed);
    }
    speed_ = speed;
}

// ---------------------------------------------------------------------------
// CarServo

CarServo::CarServo(gpio_num_t pin, ledc_channel_t channel, int initial_angle) : channel_(channel) {
    ConfigureTimer(CAR_SERVO_LEDC_TIMER, kServoResolution, 1000000 / kServoPeriodUs);
    ConfigureChannel(pin, channel_, CAR_SERVO_LEDC_TIMER);
    Write(initial_angle);
}

void CarServo::Write(int angle) {
    angle = std::clamp(angle, 0, 180);
    uint32_t pulse_us = 500 + static_cast<uint32_t>(angle) * 2000 / 180;
    uint32_t duty = pulse_us * (1u << kServoResolution) / kServoPeriodUs;
    ledc_set_duty(LEDC_LOW_SPEED_MODE, channel_, duty);
    ledc_update_duty(LEDC_LOW_SPEED_MODE, channel_);
}

// ---------------------------------------------------------------------------
// CarController

CarController::CarController(BatteryProbe battery, gpio_num_t fault_pin)
    : motors_{CarMotor(CAR_MOTOR_LEFT_PIN_A, CAR_MOTOR_LEFT_PIN_B, CAR_LEDC_CH_LEFT),
              CarMotor(CAR_MOTOR_RIGHT_PIN_A, CAR_MOTOR_RIGHT_PIN_B, CAR_LEDC_CH_RIGHT),
              CarMotor(CAR_MOTOR_REAR_PIN_A, CAR_MOTOR_REAR_PIN_B, CAR_LEDC_CH_REAR)},
      fire_motor_(CAR_MOTOR_FIRE_PIN_A, CAR_MOTOR_FIRE_PIN_B, CAR_LEDC_CH_FIRE),
      yaw_servo_(CAR_SERVO_YAW_PIN, CAR_LEDC_CH_YAW, CAR_YAW_CENTER),
      pitch_servo_(CAR_SERVO_PITCH_PIN, CAR_LEDC_CH_PITCH, CAR_PITCH_CENTER),
      hatch_servo_(CAR_SERVO_HATCH_PIN, CAR_LEDC_CH_HATCH, CAR_HATCH_CLOSED),
      yaw_angle_(CAR_YAW_CENTER),
      pitch_angle_(CAR_PITCH_CENTER),
      hatch_angle_(CAR_HATCH_CLOSED),
      yaw_target_(CAR_YAW_CENTER),
      pitch_target_(CAR_PITCH_CENTER),
      hatch_target_(CAR_HATCH_CLOSED),
      battery_(std::move(battery)),
      fault_pin_(fault_pin) {
    if (fault_pin_ != GPIO_NUM_NC) {
        gpio_config_t io = {};
        io.pin_bit_mask = 1ULL << fault_pin_;
        io.mode = GPIO_MODE_INPUT;
        io.pull_up_en = GPIO_PULLUP_ENABLE;  // backs up the board's 10k pull-up
        ESP_ERROR_CHECK(gpio_config(&io));
    }
    LoadSettings();
    queue_ = xQueueCreate(kQueueLength, sizeof(Command));
    configASSERT(queue_ != nullptr);
    // 4 KB: the task also runs the battery probe (ADC read + capacity estimate).
    xTaskCreate(ControlTask, "car_ctrl", 4096, this, 5, nullptr);
    RegisterTools();
}

void CarController::LoadSettings() {
    Settings settings(kSettingsNs, false);
    for (int i = 0; i < kWheelCount; i++) {
        // Defaults reproduce the V3 guide: forward = left and right motors in reverse.
        inverted_[i].store(settings.GetBool(kInvertKeys[i], true));
    }
}

void CarController::ControlTask(void* arg) {
    auto* self = static_cast<CarController*>(arg);
    TickType_t last_wake = xTaskGetTickCount();
    while (true) {
        self->Tick();
        xTaskDelayUntil(&last_wake, pdMS_TO_TICKS(kTickMs));
    }
}

void CarController::Tick() {
    Command cmd;
    while (xQueueReceive(queue_, &cmd, 0) == pdTRUE) {
        HandleCommand(cmd);
    }

    CheckDeviceState();
    CheckPower();

    int64_t now = NowUs();
    if (moving_ && now >= drive_end_us_) {
        for (int& target : target_speeds_) {
            target = 0;
        }
    }
    bool any_running = false;
    for (int i = 0; i < kWheelCount; i++) {
        int next = StepToward(motors_[i].speed(), target_speeds_[i], kSpeedRampPerTick);
        motors_[i].SetSpeed(next);
        any_running = any_running || next != 0 || target_speeds_[i] != 0;
    }
    moving_ = any_running;

    if (fire_motor_.speed() != 0 && now >= fire_end_us_) {
        fire_motor_.SetSpeed(0);
    }

    UpdateServos();
}

void CarController::HandleCommand(const Command& cmd) {
    switch (cmd.type) {
        case CommandType::kDrive:
            for (int i = 0; i < kWheelCount; i++) {
                target_speeds_[i] = inverted_[i].load() ? -cmd.speeds[i] : cmd.speeds[i];
            }
            drive_end_us_ = NowUs() + static_cast<int64_t>(cmd.duration_ms) * 1000;
            moving_ = true;
            break;
        case CommandType::kStop:
            StopAll();
            break;
        case CommandType::kHatch:
            if (cmd.open) {
                pending_close_ = false;
                hatch_target_ = CAR_HATCH_OPEN;
            } else {
                // Center the turret first so it clears the hatch while closing.
                fire_motor_.SetSpeed(0);
                yaw_target_ = CAR_YAW_CENTER;
                pitch_target_ = CAR_PITCH_CENTER;
                pending_close_ = true;
            }
            hatch_open_target_ = cmd.open;
            break;
        case CommandType::kAim:
            yaw_target_ = std::clamp<int>(cmd.yaw, CAR_YAW_MIN, CAR_YAW_MAX);
            pitch_target_ = std::clamp<int>(cmd.pitch, CAR_PITCH_MIN, CAR_PITCH_MAX);
            break;
        case CommandType::kFire:
            fire_end_us_ = NowUs() + static_cast<int64_t>(cmd.duration_ms) * 1000;
            fire_motor_.SetSpeed(100);
            break;
    }
}

void CarController::StopAll() {
    for (int i = 0; i < kWheelCount; i++) {
        target_speeds_[i] = 0;
        motors_[i].SetSpeed(0);
    }
    fire_motor_.SetSpeed(0);
    drive_end_us_ = 0;
    moving_ = false;
}

void CarController::CheckDeviceState() {
    DeviceState state = Application::GetInstance().GetDeviceState();
    if (state == last_state_) {
        return;
    }
    DeviceState previous = last_state_;
    last_state_ = state;

    // A new conversation started from idle (wake word or button): stop so the
    // motors do not mask the user's speech. Moves requested inside a
    // conversation keep running across listening/speaking turns.
    bool new_conversation = previous == kDeviceStateIdle &&
                            (state == kDeviceStateConnecting || state == kDeviceStateListening);
    bool unsafe = state == kDeviceStateUpgrading || state == kDeviceStateWifiConfiguring ||
                  state == kDeviceStateFatalError;
    if ((new_conversation || unsafe) && (moving_ || fire_motor_.speed() != 0)) {
        ESP_LOGI(TAG, "Stopping motors on state %s", DeviceStateMachine::GetStateName(state));
        StopAll();
    }
}

void CarController::CheckPower() {
    // Motor driver fault (DRV8833 nFAULT, active low): over-current, over-temperature or
    // under-voltage. Stop at once; the driver recovers by itself once the cause is gone.
    if (fault_pin_ != GPIO_NUM_NC) {
        bool fault = gpio_get_level(fault_pin_) == 0;
        if (fault && !motor_fault_) {
            ESP_LOGW(TAG, "Motor driver fault, stopping");
            StopAll();
        }
        motor_fault_ = fault;
    }

    if (!battery_) {
        return;
    }
    int64_t now = NowUs();
    if (now < next_battery_check_us_) {
        return;
    }
    next_battery_check_us_ = now + 2000000;
    int level = 0;
    bool charging = false;
    if (!battery_(level, charging)) {
        return;
    }
    battery_level_ = level;
    // Hysteresis on the level alone: trip at the threshold, clear 5 points above it.
    // Without a charger status pin, "charging" is a software guess from a rising voltage,
    // and the pack's voltage rises on its own once the motors stop; trusting it would let
    // the car restart, sag and stop again in a loop.
    (void)charging;
    bool low = battery_low_;
    if (level >= CAR_LOW_BATTERY_LEVEL + 5) {
        low = false;
    } else if (level <= CAR_LOW_BATTERY_LEVEL) {
        low = true;
    }
    if (low && !battery_low_) {
        ESP_LOGW(TAG, "Battery low (%d%%), stopping motors", level);
        StopAll();
    }
    battery_low_ = low;
}

const char* CarController::DriveRefusal() const {
    if (motor_fault_) {
        return "Refused: motor driver reports a fault (stall, overheating or low voltage). "
               "Check that no wheel is blocked, then try again.";
    }
    if (battery_low_) {
        return "Refused: battery is almost empty. Ask the user to charge the car.";
    }
    return nullptr;
}

void CarController::UpdateServos() {
    int yaw = StepToward(yaw_angle_, yaw_target_, kServoStepPerTick);
    int pitch = StepToward(pitch_angle_, pitch_target_, kServoStepPerTick);
    if (yaw != yaw_angle_) {
        yaw_servo_.Write(yaw);
        yaw_angle_ = yaw;
    }
    if (pitch != pitch_angle_) {
        pitch_servo_.Write(pitch);
        pitch_angle_ = pitch;
    }

    if (pending_close_ && yaw == CAR_YAW_CENTER && pitch == CAR_PITCH_CENTER) {
        hatch_target_ = CAR_HATCH_CLOSED;
        pending_close_ = false;
    }
    int hatch = StepToward(hatch_angle_, hatch_target_, kServoStepPerTick);
    if (hatch != hatch_angle_) {
        hatch_servo_.Write(hatch);
        hatch_angle_ = hatch;
    }
}

bool CarController::Enqueue(const Command& cmd) { return xQueueSend(queue_, &cmd, 0) == pdTRUE; }

void CarController::RequestStop() {
    Command cmd = {};
    cmd.type = CommandType::kStop;
    if (!Enqueue(cmd)) {
        // Queue full: drop pending commands so the stop is not lost.
        xQueueReset(queue_);
        Enqueue(cmd);
    }
}

bool CarController::IsArmed() const { return NowUs() < armed_until_us_; }

bool CarController::IsHatchOpen() const {
    return hatch_open_target_ && hatch_angle_ == CAR_HATCH_OPEN;
}

void CarController::ToggleArmed() {
    bool arm = !IsArmed();
    armed_until_us_ = arm ? NowUs() + static_cast<int64_t>(CAR_ARM_WINDOW_MS) * 1000 : 0;
    ESP_LOGI(TAG, "Launcher %s", arm ? "armed" : "disarmed");
    Application::GetInstance().Schedule([arm]() {
        auto display = Board::GetInstance().GetDisplay();
        if (display != nullptr) {
            display->ShowNotification(arm ? "Launcher ARMED (60s)" : "Launcher safe");
        }
    });
}

void CarController::RegisterTools() {
    auto& mcp = McpServer::GetInstance();

    mcp.AddTool(
        "self.car.move",
        "Drive the car. direction: forward | backward | turn_left | turn_right. "
        "speed: 30-100 percent. duration_ms: how long to drive before stopping automatically "
        "(default 3000, max 10000). Returns immediately; the car keeps moving in the background. "
        "Use this for all normal movement instead of driving single wheels.",
        PropertyList({Property("direction", kPropertyTypeString),
                      Property("speed", kPropertyTypeInteger, 80, kMinMoveSpeed, 100),
                      Property("duration_ms", kPropertyTypeInteger, CAR_DEFAULT_MOVE_MS, 200,
                               CAR_MAX_MOVE_MS)}),
        [this](const PropertyList& properties) -> ReturnValue {
            std::string direction = properties["direction"].value<std::string>();
            int speed = properties["speed"].value<int>();
            // Logical wheel directions: +left/+right drive forward, +rear swings the
            // tail so the car turns left.
            int left = 0, right = 0, rear = 0;
            if (direction == "forward") {
                left = right = speed;
            } else if (direction == "backward") {
                left = right = -speed;
            } else if (direction == "turn_left") {
                left = -speed;
                right = speed;
                rear = speed;
            } else if (direction == "turn_right") {
                left = speed;
                right = -speed;
                rear = -speed;
            } else {
                return "Error: direction must be forward, backward, turn_left or turn_right";
            }
            if (const char* refusal = DriveRefusal()) {
                return refusal;
            }
            Command cmd = {};
            cmd.type = CommandType::kDrive;
            cmd.speeds[kWheelLeft] = left;
            cmd.speeds[kWheelRight] = right;
            cmd.speeds[kWheelRear] = rear;
            cmd.duration_ms = properties["duration_ms"].value<int>();
            if (!Enqueue(cmd)) {
                return "Error: car is busy, try again";
            }
            return true;
        });

    mcp.AddTool("self.car.drive_wheels",
                "Advanced: drive each wheel directly. left, right, rear: -100..100 percent "
                "(positive = the wheel's forward direction, 0 = stop). duration_ms: auto-stop time "
                "(default 3000, max 10000). Prefer self.car.move for normal driving.",
                PropertyList({Property("left", kPropertyTypeInteger, 0, -100, 100),
                              Property("right", kPropertyTypeInteger, 0, -100, 100),
                              Property("rear", kPropertyTypeInteger, 0, -100, 100),
                              Property("duration_ms", kPropertyTypeInteger, CAR_DEFAULT_MOVE_MS,
                                       200, CAR_MAX_MOVE_MS)}),
                [this](const PropertyList& properties) -> ReturnValue {
                    if (const char* refusal = DriveRefusal()) {
                        return refusal;
                    }
                    Command cmd = {};
                    cmd.type = CommandType::kDrive;
                    cmd.speeds[kWheelLeft] = properties["left"].value<int>();
                    cmd.speeds[kWheelRight] = properties["right"].value<int>();
                    cmd.speeds[kWheelRear] = properties["rear"].value<int>();
                    cmd.duration_ms = properties["duration_ms"].value<int>();
                    if (!Enqueue(cmd)) {
                        return "Error: car is busy, try again";
                    }
                    return true;
                });

    mcp.AddTool("self.car.stop", "Stop all wheels and the launcher immediately.", PropertyList(),
                [this](const PropertyList& properties) -> ReturnValue {
                    RequestStop();
                    return true;
                });

    mcp.AddTool("self.car.turret.set_hatch",
                "Open or close the turret hatch. The turret must be open before aiming or firing. "
                "Closing re-centers the turret first.",
                PropertyList({Property("open", kPropertyTypeBoolean)}),
                [this](const PropertyList& properties) -> ReturnValue {
                    Command cmd = {};
                    cmd.type = CommandType::kHatch;
                    cmd.open = properties["open"].value<bool>();
                    if (!Enqueue(cmd)) {
                        return "Error: car is busy, try again";
                    }
                    // Update now so an aim call right after this one is accepted.
                    hatch_open_target_ = cmd.open;
                    return true;
                });

    mcp.AddTool("self.car.turret.aim",
                "Aim the open turret. yaw and pitch are offsets in degrees from center "
                "(0 = straight ahead); values outside the mechanical range are clamped.",
                PropertyList({Property("yaw", kPropertyTypeInteger, 0, -90, 90),
                              Property("pitch", kPropertyTypeInteger, 0, -90, 90)}),
                [this](const PropertyList& properties) -> ReturnValue {
                    if (!hatch_open_target_) {
                        return "Error: open the turret hatch first";
                    }
                    Command cmd = {};
                    cmd.type = CommandType::kAim;
                    cmd.yaw = CAR_YAW_CENTER + properties["yaw"].value<int>();
                    cmd.pitch = CAR_PITCH_CENTER + properties["pitch"].value<int>();
                    if (!Enqueue(cmd)) {
                        return "Error: car is busy, try again";
                    }
                    return true;
                });

    mcp.AddTool(
        "self.car.turret.fire",
        "Fire one BB shot. Only works while the launcher is armed: the user must double-click "
        "the BOOT button on the car to arm it for 60 seconds. If firing is refused, tell the "
        "user why and never aim at people or animals.",
        PropertyList({Property("duration_ms", kPropertyTypeInteger, CAR_DEFAULT_FIRE_MS, 100,
                               CAR_MAX_FIRE_MS)}),
        [this](const PropertyList& properties) -> ReturnValue {
            if (!IsArmed()) {
                return "Refused: launcher is not armed. Ask the user to double-click the BOOT "
                       "button on the car.";
            }
            if (!IsHatchOpen()) {
                return "Refused: turret hatch is not fully open yet";
            }
            if (NowUs() - last_fire_us_ < static_cast<int64_t>(CAR_FIRE_COOLDOWN_MS) * 1000) {
                return "Refused: launcher is cooling down, wait 2 seconds";
            }
            if (const char* refusal = DriveRefusal()) {
                return refusal;
            }
            Command cmd = {};
            cmd.type = CommandType::kFire;
            cmd.duration_ms = properties["duration_ms"].value<int>();
            if (!Enqueue(cmd)) {
                return "Error: car is busy, try again";
            }
            last_fire_us_ = NowUs();
            return true;
        });

    mcp.AddTool(
        "self.car.get_status",
        "Get car status: whether it is moving, remaining drive time, turret angles, hatch state "
        "and whether the launcher is armed.",
        PropertyList(), [this](const PropertyList& properties) -> ReturnValue {
            int64_t now = NowUs();
            int64_t remaining_ms = moving_ ? std::max<int64_t>(0, (drive_end_us_ - now) / 1000) : 0;
            int64_t armed_s = IsArmed() ? (armed_until_us_ - now) / 1000000 : 0;
            cJSON* json = cJSON_CreateObject();
            cJSON_AddBoolToObject(json, "moving", moving_);
            cJSON_AddNumberToObject(json, "remaining_ms", static_cast<double>(remaining_ms));
            cJSON_AddBoolToObject(json, "hatch_open", IsHatchOpen());
            cJSON_AddNumberToObject(json, "yaw", yaw_angle_ - CAR_YAW_CENTER);
            cJSON_AddNumberToObject(json, "pitch", pitch_angle_ - CAR_PITCH_CENTER);
            cJSON_AddBoolToObject(json, "armed", armed_s > 0);
            cJSON_AddNumberToObject(json, "armed_remaining_s", static_cast<double>(armed_s));
            if (battery_level_ >= 0) {
                cJSON_AddNumberToObject(json, "battery_percent", battery_level_);
                cJSON_AddBoolToObject(json, "battery_low", battery_low_);
            }
            if (fault_pin_ != GPIO_NUM_NC) {
                cJSON_AddBoolToObject(json, "motor_fault", motor_fault_);
            }
            return json;
        });

    mcp.AddTool(
        "self.car.set_motor_direction",
        "Calibrate a wheel whose direction is reversed (e.g. it spins backward when the car "
        "should go forward). wheel: left | right | rear. reverse: true flips the wheel's "
        "current direction. The setting is saved permanently.",
        PropertyList({Property("wheel", kPropertyTypeString),
                      Property("reverse", kPropertyTypeBoolean, true)}),
        [this](const PropertyList& properties) -> ReturnValue {
            std::string wheel = properties["wheel"].value<std::string>();
            int index = -1;
            for (int i = 0; i < kWheelCount; i++) {
                if (wheel == kWheelNames[i]) {
                    index = i;
                }
            }
            if (index < 0) {
                return "Error: wheel must be left, right or rear";
            }
            if (!properties["reverse"].value<bool>()) {
                return true;
            }
            // Stop first: inverted_ is read by the control task when a drive starts.
            RequestStop();
            bool inverted = !inverted_[index].load();
            inverted_[index].store(inverted);
            Settings settings(kSettingsNs, true);
            settings.SetBool(kInvertKeys[index], inverted);
            ESP_LOGI(TAG, "Wheel %s inverted=%d", kWheelNames[index], inverted);
            return true;
        });
}

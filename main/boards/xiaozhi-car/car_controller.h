#ifndef XIAOZHI_CAR_CONTROLLER_H_
#define XIAOZHI_CAR_CONTROLLER_H_

#include <driver/gpio.h>
#include <driver/ledc.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include <freertos/task.h>

#include <atomic>
#include <cstdint>
#include <functional>

#include "device_state.h"

// DC motor on a 2-input H-bridge (MX1508/DRV8833 style). Pin A carries PWM,
// pin B selects direction, so each motor needs only one LEDC channel.
class CarMotor {
public:
    CarMotor(gpio_num_t pin_a, gpio_num_t pin_b, ledc_channel_t channel);
    // speed: -100..100 (percent). 0 lets the motor coast.
    void SetSpeed(int speed);
    int speed() const { return speed_; }

private:
    gpio_num_t pin_b_;
    ledc_channel_t channel_;
    int speed_ = 0;

    void WriteDuty(int percent);
};

class CarServo {
public:
    CarServo(gpio_num_t pin, ledc_channel_t channel, int initial_angle);
    void Write(int angle);

private:
    ledc_channel_t channel_;
};

// Owns all car actuators. Every actuator write happens in one control task, so
// MCP callbacks and button handlers only enqueue commands and never block.
class CarController {
public:
    // Reads the battery: fills level (percent) and charging, returns false when
    // the board cannot measure it.
    using BatteryProbe = std::function<bool(int& level, bool& charging)>;

    // battery: optional probe (expansion board rev2). fault_pin: optional
    // active-low motor driver fault input, GPIO_NUM_NC when absent.
    explicit CarController(BatteryProbe battery = nullptr, gpio_num_t fault_pin = GPIO_NUM_NC);

    // Physical safety interlock for the launcher, bound to BOOT double-click.
    void ToggleArmed();
    // Immediate stop of wheels and launcher, safe to call from any task.
    void RequestStop();

private:
    enum Wheel { kWheelLeft = 0, kWheelRight = 1, kWheelRear = 2, kWheelCount = 3 };

    enum class CommandType : uint8_t { kDrive, kStop, kHatch, kAim, kFire };

    struct Command {
        CommandType type;
        int16_t speeds[kWheelCount];
        int32_t duration_ms;
        int16_t yaw;
        int16_t pitch;
        bool open;
    };

    CarMotor motors_[kWheelCount];
    CarMotor fire_motor_;
    CarServo yaw_servo_;
    CarServo pitch_servo_;
    CarServo hatch_servo_;

    QueueHandle_t queue_ = nullptr;
    // Written by MCP callbacks (main task), read by the control task.
    std::atomic<bool> inverted_[kWheelCount];

    // Written by the control task, read by MCP callbacks.
    std::atomic<bool> moving_{false};
    std::atomic<int64_t> drive_end_us_{0};
    std::atomic<int> yaw_angle_;
    std::atomic<int> pitch_angle_;
    std::atomic<int> hatch_angle_;
    std::atomic<bool> hatch_open_target_{false};
    std::atomic<int64_t> armed_until_us_{0};
    std::atomic<int64_t> last_fire_us_{0};
    std::atomic<int> battery_level_{-1};  // -1: not measured
    std::atomic<bool> battery_low_{false};
    std::atomic<bool> motor_fault_{false};

    // Set once in the constructor, before the control task starts.
    BatteryProbe battery_;
    gpio_num_t fault_pin_;

    // Control task state only.
    int64_t next_battery_check_us_ = 0;
    int target_speeds_[kWheelCount] = {0, 0, 0};
    int yaw_target_;
    int pitch_target_;
    int hatch_target_;
    bool pending_close_ = false;
    int64_t fire_end_us_ = 0;
    DeviceState last_state_ = kDeviceStateUnknown;

    static void ControlTask(void* arg);
    void Tick();
    void HandleCommand(const Command& cmd);
    void StopAll();
    void CheckDeviceState();
    void CheckPower();
    void UpdateServos();
    // Non-empty when driving must be refused (low battery or driver fault).
    const char* DriveRefusal() const;

    bool Enqueue(const Command& cmd);
    bool IsArmed() const;
    bool IsHatchOpen() const;
    void LoadSettings();
    void RegisterTools();
};

#endif  // XIAOZHI_CAR_CONTROLLER_H_

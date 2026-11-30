#include <driver/spi_common.h>
#include <esp_lcd_panel_io.h>
#include <esp_lcd_panel_ops.h>
#include <esp_lcd_panel_vendor.h>
#include <esp_log.h>

#include "adc_battery_monitor.h"
#include "application.h"
#include "button.h"
#include "car_controller.h"
#include "codecs/no_audio_codec.h"
#include "config.h"
#include "display/lcd_display.h"
#include "led/single_led.h"
#include "wifi_board.h"

#if defined(LCD_TYPE_ILI9341_SERIAL)
#include "esp_lcd_ili9341.h"
#endif

#define TAG "XiaozhiCar"

// MAX98357A behind I2S; on expansion board rev2 its SD pin is on a GPIO so the amplifier
// is switched off (no idle hiss, less current) whenever the audio output is disabled.
class CarAudioCodec : public NoAudioCodecSimplex {
public:
    CarAudioCodec(gpio_num_t pa_pin)
        : NoAudioCodecSimplex(AUDIO_INPUT_SAMPLE_RATE, AUDIO_OUTPUT_SAMPLE_RATE,
                              AUDIO_I2S_SPK_GPIO_BCLK, AUDIO_I2S_SPK_GPIO_LRCK,
                              AUDIO_I2S_SPK_GPIO_DOUT, AUDIO_I2S_MIC_GPIO_SCK,
                              AUDIO_I2S_MIC_GPIO_WS, AUDIO_I2S_MIC_GPIO_DIN),
          pa_pin_(pa_pin) {
        if (pa_pin_ != GPIO_NUM_NC) {
            gpio_config_t io = {};
            io.pin_bit_mask = 1ULL << pa_pin_;
            io.mode = GPIO_MODE_OUTPUT;
            ESP_ERROR_CHECK(gpio_config(&io));
            gpio_set_level(pa_pin_, 0);
        }
    }

    void EnableOutput(bool enable) override {
        // Mute before the clocks stop and unmute after they run, so the speaker does not pop.
        if (!enable && pa_pin_ != GPIO_NUM_NC) {
            gpio_set_level(pa_pin_, 0);
        }
        NoAudioCodecSimplex::EnableOutput(enable);
        if (enable && pa_pin_ != GPIO_NUM_NC) {
            gpio_set_level(pa_pin_, 1);
        }
    }

private:
    gpio_num_t pa_pin_;
};

class XiaozhiCarBoard : public WifiBoard {
private:
    Button boot_button_;
    LcdDisplay* display_ = nullptr;
    CarController* car_ = nullptr;
    AdcBatteryMonitor* battery_monitor_ = nullptr;

    void InitializeBatteryMonitor() {
#ifdef CONFIG_XIAOZHI_CAR_REV2
        // The estimator's curve is for one Li-ion cell. Scale the divider so it reports the
        // per-cell voltage of the 2S pack: (Ru' + Rl) / Rl = ((Ru + Rl) / Rl) / cells.
        float upper =
            (CAR_BATTERY_R_UPPER + CAR_BATTERY_R_LOWER) / CAR_BATTERY_CELLS - CAR_BATTERY_R_LOWER;
        battery_monitor_ = new AdcBatteryMonitor(CAR_BATTERY_ADC_UNIT, CAR_BATTERY_ADC_CHANNEL,
                                                 upper, CAR_BATTERY_R_LOWER, GPIO_NUM_NC);
        ESP_LOGI(TAG, "Battery sense on ADC1 ch%d, %d cells", (int)CAR_BATTERY_ADC_CHANNEL,
                 CAR_BATTERY_CELLS);
#endif
    }

    void InitializeSpi() {
        spi_bus_config_t buscfg = {};
        buscfg.mosi_io_num = DISPLAY_MOSI_PIN;
        buscfg.miso_io_num = GPIO_NUM_NC;
        buscfg.sclk_io_num = DISPLAY_CLK_PIN;
        buscfg.quadwp_io_num = GPIO_NUM_NC;
        buscfg.quadhd_io_num = GPIO_NUM_NC;
        buscfg.max_transfer_sz = DISPLAY_WIDTH * DISPLAY_HEIGHT * sizeof(uint16_t);
        ESP_ERROR_CHECK(spi_bus_initialize(SPI3_HOST, &buscfg, SPI_DMA_CH_AUTO));
    }

    void InitializeLcdDisplay() {
        esp_lcd_panel_io_handle_t panel_io = nullptr;
        esp_lcd_panel_handle_t panel = nullptr;

        esp_lcd_panel_io_spi_config_t io_config = {};
        io_config.cs_gpio_num = DISPLAY_CS_PIN;
        io_config.dc_gpio_num = DISPLAY_DC_PIN;
        io_config.spi_mode = DISPLAY_SPI_MODE;
        io_config.pclk_hz = 40 * 1000 * 1000;
        io_config.trans_queue_depth = 10;
        io_config.lcd_cmd_bits = 8;
        io_config.lcd_param_bits = 8;
        ESP_ERROR_CHECK(esp_lcd_new_panel_io_spi(SPI3_HOST, &io_config, &panel_io));

        esp_lcd_panel_dev_config_t panel_config = {};
        panel_config.reset_gpio_num = DISPLAY_RST_PIN;
        panel_config.rgb_ele_order = DISPLAY_RGB_ORDER;
        panel_config.bits_per_pixel = 16;
#if defined(LCD_TYPE_ILI9341_SERIAL)
        ESP_ERROR_CHECK(esp_lcd_new_panel_ili9341(panel_io, &panel_config, &panel));
#else
        ESP_ERROR_CHECK(esp_lcd_new_panel_st7789(panel_io, &panel_config, &panel));
#endif
        esp_lcd_panel_reset(panel);
        esp_lcd_panel_init(panel);
        esp_lcd_panel_invert_color(panel, DISPLAY_INVERT_COLOR);
        esp_lcd_panel_swap_xy(panel, DISPLAY_SWAP_XY);
        esp_lcd_panel_mirror(panel, DISPLAY_MIRROR_X, DISPLAY_MIRROR_Y);

        display_ = new SpiLcdDisplay(panel_io, panel, DISPLAY_WIDTH, DISPLAY_HEIGHT,
                                     DISPLAY_OFFSET_X, DISPLAY_OFFSET_Y, DISPLAY_MIRROR_X,
                                     DISPLAY_MIRROR_Y, DISPLAY_SWAP_XY);
    }

    void InitializeButtons() {
        // Click: physical emergency stop for the wheels, then toggle chat.
        boot_button_.OnClick([this]() {
            auto& app = Application::GetInstance();
            if (app.GetDeviceState() == kDeviceStateStarting) {
                EnterWifiConfigMode();
                return;
            }
            car_->RequestStop();
            app.ToggleChatState();
        });
        // Double-click: arm or disarm the BB launcher for a limited window.
        boot_button_.OnDoubleClick([this]() { car_->ToggleArmed(); });
    }

public:
    XiaozhiCarBoard() : boot_button_(BOOT_BUTTON_GPIO) {
        InitializeSpi();
        InitializeLcdDisplay();
        InitializeBatteryMonitor();
        CarController::BatteryProbe probe = nullptr;
        if (battery_monitor_ != nullptr) {
            probe = [monitor = battery_monitor_](int& level, bool& charging) {
                level = monitor->GetBatteryLevel();
                charging = monitor->IsCharging();
                return true;
            };
        }
        car_ = new CarController(probe, CAR_MOTOR_FAULT_PIN);
        InitializeButtons();
        GetBacklight()->RestoreBrightness();
    }

    virtual Led* GetLed() override {
        static SingleLed led(BUILTIN_LED_GPIO);
        return &led;
    }

    virtual AudioCodec* GetAudioCodec() override {
        static CarAudioCodec audio_codec(AUDIO_CODEC_PA_PIN);
        return &audio_codec;
    }

    virtual bool GetBatteryLevel(int& level, bool& charging, bool& discharging) override {
        if (battery_monitor_ == nullptr) {
            return false;
        }
        charging = battery_monitor_->IsCharging();
        discharging = !charging;
        level = battery_monitor_->GetBatteryLevel();
        return true;
    }

    virtual Display* GetDisplay() override { return display_; }

    virtual Backlight* GetBacklight() override {
        static PwmBacklight backlight(DISPLAY_BACKLIGHT_PIN, DISPLAY_BACKLIGHT_OUTPUT_INVERT);
        return &backlight;
    }
};

DECLARE_BOARD(XiaozhiCarBoard);

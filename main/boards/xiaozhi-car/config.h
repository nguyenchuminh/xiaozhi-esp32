#ifndef _BOARD_CONFIG_H_
#define _BOARD_CONFIG_H_

#include <driver/gpio.h>
#include <driver/ledc.h>
#include <hal/adc_types.h>

// XiaoZhi Car V3 (小智小车 V3): single ESP32-S3 with plug-in expansion board.
// Pin map follows the V3 build guide. Audio and display wiring are identical
// to the bread-compact-wifi-lcd breadboard so existing builds can be reused.

#define AUDIO_INPUT_SAMPLE_RATE 16000
#define AUDIO_OUTPUT_SAMPLE_RATE 24000

// INMP441 microphone (L/R tied to GND)
#define AUDIO_I2S_MIC_GPIO_WS GPIO_NUM_4
#define AUDIO_I2S_MIC_GPIO_SCK GPIO_NUM_5
#define AUDIO_I2S_MIC_GPIO_DIN GPIO_NUM_6

// MAX98357A amplifier
#define AUDIO_I2S_SPK_GPIO_DOUT GPIO_NUM_7
#define AUDIO_I2S_SPK_GPIO_BCLK GPIO_NUM_15
#define AUDIO_I2S_SPK_GPIO_LRCK GPIO_NUM_16

#define BUILTIN_LED_GPIO GPIO_NUM_48
#define BOOT_BUTTON_GPIO GPIO_NUM_0

// 2.4-inch SPI LCD (8-pin module)
#define DISPLAY_BACKLIGHT_PIN GPIO_NUM_42
#define DISPLAY_MOSI_PIN GPIO_NUM_47
#define DISPLAY_CLK_PIN GPIO_NUM_21
#define DISPLAY_DC_PIN GPIO_NUM_40
#define DISPLAY_RST_PIN GPIO_NUM_45
#define DISPLAY_CS_PIN GPIO_NUM_41

#if defined(CONFIG_LCD_ST7789_240X320)
#define LCD_TYPE_ST7789_SERIAL
#define DISPLAY_INVERT_COLOR true
#define DISPLAY_RGB_ORDER LCD_RGB_ELEMENT_ORDER_RGB
#define DISPLAY_MIRROR_X false
#elif defined(CONFIG_LCD_ST7789_240X320_NO_IPS)
#define LCD_TYPE_ST7789_SERIAL
#define DISPLAY_INVERT_COLOR false
#define DISPLAY_RGB_ORDER LCD_RGB_ELEMENT_ORDER_RGB
#define DISPLAY_MIRROR_X false
#elif defined(CONFIG_LCD_ILI9341_240X320)
#define LCD_TYPE_ILI9341_SERIAL
#define DISPLAY_INVERT_COLOR true
#define DISPLAY_RGB_ORDER LCD_RGB_ELEMENT_ORDER_BGR
#define DISPLAY_MIRROR_X true
#elif defined(CONFIG_LCD_ILI9341_240X320_NO_IPS)
#define LCD_TYPE_ILI9341_SERIAL
#define DISPLAY_INVERT_COLOR false
#define DISPLAY_RGB_ORDER LCD_RGB_ELEMENT_ORDER_BGR
#define DISPLAY_MIRROR_X true
#else
#error "xiaozhi-car supports only 240x320 ST7789 or ILI9341 LCD types"
#endif

#define DISPLAY_WIDTH 240
#define DISPLAY_HEIGHT 320
#define DISPLAY_MIRROR_Y false
#define DISPLAY_SWAP_XY false
#define DISPLAY_OFFSET_X 0
#define DISPLAY_OFFSET_Y 0
#define DISPLAY_BACKLIGHT_OUTPUT_INVERT false
#define DISPLAY_SPI_MODE 0

// DC motors (2-wire H-bridge inputs). The first pin is driven with PWM, the
// second pin selects direction. Logical direction can be inverted at runtime
// with the self.car.set_motor_direction tool (stored in NVS).
#define CAR_MOTOR_LEFT_PIN_A GPIO_NUM_17
#define CAR_MOTOR_LEFT_PIN_B GPIO_NUM_18
#define CAR_MOTOR_RIGHT_PIN_A GPIO_NUM_3
#define CAR_MOTOR_RIGHT_PIN_B GPIO_NUM_8
#define CAR_MOTOR_REAR_PIN_A GPIO_NUM_9
#define CAR_MOTOR_REAR_PIN_B GPIO_NUM_10
#define CAR_MOTOR_FIRE_PIN_A GPIO_NUM_11
#define CAR_MOTOR_FIRE_PIN_B GPIO_NUM_12

// Turret servos
#define CAR_SERVO_YAW_PIN GPIO_NUM_13
#define CAR_SERVO_PITCH_PIN GPIO_NUM_14
#define CAR_SERVO_HATCH_PIN GPIO_NUM_2

// Servo angles in degrees. Center values match the assembly guide; adjust the
// limits if your printed turret has a different range of motion.
#define CAR_YAW_CENTER 90
#define CAR_YAW_MIN 30
#define CAR_YAW_MAX 150
#define CAR_PITCH_CENTER 90
#define CAR_PITCH_MIN 60
#define CAR_PITCH_MAX 120
#define CAR_HATCH_OPEN 0
#define CAR_HATCH_CLOSED 90

// LEDC allocation. Channel 0 / timer 0 are used by PwmBacklight.
#define CAR_SERVO_LEDC_TIMER LEDC_TIMER_1
#define CAR_MOTOR_LEDC_TIMER LEDC_TIMER_2
#define CAR_LEDC_CH_YAW LEDC_CHANNEL_1
#define CAR_LEDC_CH_PITCH LEDC_CHANNEL_2
#define CAR_LEDC_CH_HATCH LEDC_CHANNEL_3
#define CAR_LEDC_CH_LEFT LEDC_CHANNEL_4
#define CAR_LEDC_CH_RIGHT LEDC_CHANNEL_5
#define CAR_LEDC_CH_REAR LEDC_CHANNEL_6
#define CAR_LEDC_CH_FIRE LEDC_CHANNEL_7

// 20 kHz keeps motor PWM whine above the audible range.
#define CAR_MOTOR_PWM_FREQ_HZ 20000

// Motion safety limits
#define CAR_DEFAULT_MOVE_MS 3000
#define CAR_MAX_MOVE_MS 10000

// Expansion board rev2 (CONFIG_XIAOZHI_CAR_REV2). Motor, servo, audio and
// display pins are unchanged; rev2 adds three signals on pins that rev1 only
// broke out to the IO header.
#ifdef CONFIG_XIAOZHI_CAR_REV2
// 2S battery through a 100k / 22k divider (+100 nF) into ADC1_CH0 = GPIO1.
#define CAR_BATTERY_ADC_UNIT ADC_UNIT_1
#define CAR_BATTERY_ADC_CHANNEL ADC_CHANNEL_0
#define CAR_BATTERY_R_UPPER 100000.0f
#define CAR_BATTERY_R_LOWER 22000.0f
#define CAR_BATTERY_CELLS 2
// MAX98357A SD pin: high = on. Low mutes and drops the amplifier's idle hiss.
#define AUDIO_CODEC_PA_PIN GPIO_NUM_39
// DRV8833 nFAULT of both drivers, open drain, wired-OR, 10k pull-up to 3V3.
// GPIO38 is an input only, so a DevKitC-1 v1.1 RGB LED on it stays untouched.
#define CAR_MOTOR_FAULT_PIN GPIO_NUM_38
#else
#define AUDIO_CODEC_PA_PIN GPIO_NUM_NC
#define CAR_MOTOR_FAULT_PIN GPIO_NUM_NC
#endif

// At or below this battery level (percent) the car stops and refuses to drive
// or fire until the level is 5 points higher; servos and voice keep working.
#define CAR_LOW_BATTERY_LEVEL 5

// Launcher safety: firing is allowed only while armed by double-clicking BOOT.
#define CAR_ARM_WINDOW_MS 60000
#define CAR_FIRE_COOLDOWN_MS 2000
#define CAR_DEFAULT_FIRE_MS 400
#define CAR_MAX_FIRE_MS 1500

#endif  // _BOARD_CONFIG_H_

// Drop-in CodeLabs case. Press UP or DOWN to count. OK resets to zero.
#include "app_case.h"
#include "lvgl.h"
#include "esp_log.h"

static lv_obj_t *value, *last, *meter;
static int count;

static lv_obj_t *caption(lv_obj_t *parent, int y, const lv_font_t *font,
                         unsigned int color, const char *text)
{
    lv_obj_t *label = lv_label_create(parent);
    lv_obj_set_style_text_font(label, font, 0);
    lv_obj_set_style_text_color(label, lv_color_hex(color), 0);
    lv_label_set_text(label, text);
    lv_obj_align(label, LV_ALIGN_TOP_MID, 0, y);
    return label;
}

static void update(const char *key)
{
    lv_label_set_text_fmt(value, "%02d", count);
    lv_label_set_text(last, key);
    lv_bar_set_value(meter, count, LV_ANIM_OFF);
    ESP_LOGI("key_check", "key=%s count=%d", key, count);
}

void app_case_start(void)
{
    lv_obj_t *screen = lv_obj_create(NULL);
    lv_obj_set_style_bg_color(screen, lv_color_hex(0x102438), 0);
    lv_obj_set_style_bg_opa(screen, LV_OPA_COVER, 0);
    lv_obj_remove_flag(screen, LV_OBJ_FLAG_SCROLLABLE);
    caption(screen, 25, &lv_font_montserrat_14, 0x6CE3D3, "AI PASSPORT   /   01");
    caption(screen, 54, &lv_font_montserrat_28, 0xF4F6F9, "Key Check");
    value = caption(screen, 106, &lv_font_montserrat_48, 0xFFFFFF, "00");
    meter = lv_bar_create(screen);
    lv_obj_set_size(meter, 180, 8);
    lv_obj_align(meter, LV_ALIGN_TOP_MID, 0, 173);
    lv_obj_set_style_bg_color(meter, lv_color_hex(0x355067), LV_PART_MAIN);
    lv_obj_set_style_bg_color(meter, lv_color_hex(0x6CE3D3), LV_PART_INDICATOR);
    lv_bar_set_range(meter, 0, 99);
    last = caption(screen, 197, &lv_font_montserrat_20, 0xFFCE7A, "READY");
    caption(screen, 246, &lv_font_montserrat_16, 0xE7EDF4, "UP  +1     DOWN  -1");
    caption(screen, 273, &lv_font_montserrat_14, 0xA9BFD1, "OK   /   RESET");
    lv_screen_load(screen);
    count = 0;
    update("READY");
}

void app_case_on_key(bsp_btn_t key, bsp_btn_ev_t event)
{
    if (event != BSP_BTN_PRESS || !value) return;
    switch (key) {
    case BSP_BTN_UP:
        if (count < 99) ++count;
        update("UP");
        break;
    case BSP_BTN_DOWN:
        if (count > 0) --count;
        update("DOWN");
        break;
    case BSP_BTN_OK:
        count = 0;
        update("RESET");
        break;
    }
}

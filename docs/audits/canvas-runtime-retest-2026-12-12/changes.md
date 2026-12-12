# 42 项差异复测明细

原验收脚本、观察编号与预期值均使用 [首轮验收记录](../canvas-runtime-2026-12-12/report.md) 中保存的版本。复测使用隔离的内存 SQLite 和模拟供应商。每行的修复后值与原预期一致。[^evidence]

| 原编号 | 观察点 | 修复前实测 | 修复后实测 |
| ---: | --- | --- | --- |
| 2 | `restart_after_expiry` | `["prepared"]` | `[]` |
| 4 | `reentry_after_max_duration` | `0` | `1` |
| 7 | `overlapping_skus_after_window` | `0` | `1` |
| 8 | `past_absolute_date` | `["prepared"]` | `[]` |
| 9 | `string_offset_specific_time` | `"2026-12-13T10:00:00.000Z"` | `"2026-12-13T18:00:00.000Z"` |
| 11 | `runtime_user_zone` | `"2026-12-13T09:00:00.000Z"` | `"2026-12-13T01:00:00.000Z"` |
| 13 | `conversion_at_60h_of_72h` | `0` | `1` |
| 15 | `longest_path_seconds` | `432000` | `5` |
| 16 | `decision_unconnected_no_exits` | `{"error":"Action path “decision” needs exactly two routes."}` | `true` |
| 17 | `event_properties_preview` | `{"m1":"first-TRAIL-02","m2":"second-TRAIL-02"}` | `{"m1":"first-TRAIL-02","m2":"second-"}` |
| 18 | `event_properties_runtime` | `{"m1":"first-","m2":"second-"}` | `{"m1":"first-TRAIL-02","m2":"second-"}` |
| 19 | `audience_order_locked_after_launch` | `false` | `true` |
| 21 | `exit_before_action_preview` | `true` | `false` |
| 25 | `dynamic_same_sku` | `false` | `true` |
| 26 | `email_address_updated` | `false` | `true` |
| 27 | `array_change_trigger` | `true` | `false` |
| 28 | `official_entry_variable` | `""` | `"TRAIL-01"` |
| 29 | `official_same_step_reference` | `""` | `"7"` |
| 32 | `invalid_number` | `{"error":"Context stock must be a number."}` | `{"stock":7,"other":true,"continued":true}` |
| 33 | `abort_one_variable` | `{"error":"Message aborted: skip, line:1, col:1"}` | `{"stock":7,"other":true,"continued":true}` |
| 34 | `unavailable_product_without_retry_continues` | `{"error":"Connected Content is unavailable for https://example.invalid/product. Configure the allowed host and render on the server., line:1, col:1"}` | `true` |
| 35 | `context_50kb_keeps_first_only` | `["text","copy"]` | `["text"]` |
| 36 | `invalid_name_length` | `false` | `true` |
| 37 | `oversize_definition` | `false` | `true` |
| 38 | `default_frequency_rules` | `10` | `15` |
| 39 | `frequency_rule_rejects_101` | `false` | `true` |
| 40 | `one_invalid_member_in_batch` | `{"result":{"error":"Context qty must be a number."},"good":false,"bad":false}` | `{"result":2,"good":true,"bad":true}` |
| 41 | `empty_result_keeps_old_value` | `""` | `"original"` |
| 42 | `entry_properties_over_50kb` | `true` | `false` |
| 43 | `action_entry_parallel_skus` | `["TRAIL-01"]` | `["TRAIL-01","TRAIL-02"]` |
| 47 | `shared_email_second` | `false` | `true` |
| 48 | `ineligible_at_first_local_schedule_check` | `true` | `false` |
| 50 | `quiet_hours_preparation` | `"prepared"` | `"quiet_hours_aborted"` |
| 52 | `api_quiet_requeued` | `true` | `false` |
| 53 | `email_subject_official_and_local` | `"A= B=Boots"` | `"A=Boots B=Boots"` |
| 54 | `push_body_official_and_local` | `"A= B=Boots"` | `"A=Boots B=Boots"` |
| 55 | `object_serialization_filter` | `{"error":"\"[object Object]\" is not valid JSON"}` | `7` |
| 56 | `optimizer_no_signal` | `true` | `false` |
| 57 | `optimizer_push_rejects_click_goal` | `false` | `true` |
| 58 | `optimizer_rejects_six_variants` | `false` | `true` |
| 62 | `priority_protects_earlier_canvas_through_context` | `false` | `true` |
| 64 | `priority_protects_earlier_canvas_same_priority` | `false` | `true` |

[^evidence]: [原始实测](../canvas-runtime-2026-12-12/observations.json) · [本轮实测](observations.json) · [自动化断言](../../../tests/canvas-braze-observations.test.mjs)

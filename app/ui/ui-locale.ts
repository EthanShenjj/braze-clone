"use client";
import { createContext, useContext } from "react";
import { translate, type Locale } from "@/lib/i18n";

export const UiLocale = createContext<Locale>("en");
export function useUiText() {
  const locale = useContext(UiLocale);
  return (text: string) => translate(locale, text);
}

export function usePickerText(label: string) {
  const locale = useContext(UiLocale);
  const zh = locale === "zh-CN";
  const name = translate(locale, label);
  return {
    toggle: zh ? "展开或收起" + name : "Toggle " + name,
    list: zh ? name + "选项" : name + " options",
    status(count: number, selected?: number) {
      const choices = zh ? "有 " + count + " 个可用选项。" : count + (count === 1 ? " option available." : " options available.");
      const selection = selected == null ? "" : zh ? "已选 " + selected + " 项。" : " " + selected + " selected.";
      return choices + selection + (zh
        ? "用方向键浏览，回车选择，按 Esc 或 Tab 关闭。"
        : " Use arrow keys to navigate, Enter to select, Escape or Tab to close.");
    }
  };
}

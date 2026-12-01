// Status bar for the Herd layout: shows machine, git branch, agent count,
// live AGY 5h/weekly & Codex quota pills, scheduler queue count, and quick "+ Herd Space" launcher.

import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, agents, theme, run, window, keys, home, readTextFile, openOverlay, checking } from "herdr";

function parseJsonSafe(raw) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function pctColor(t, pct, softCap, hardCap) {
  if (pct == null) return t.dim;
  if (pct >= hardCap) return t.blocked;
  if (pct >= softCap) return t.working;
  return t.muted;
}

export default class HerdStatus extends View {
  init(_props, cx) {
    this.agy5h = null;
    this.agyWk = null;
    this.codexPct = null;
    this.queuePending = 0;
    this.policy = { agy_5h_soft_cap: 80, agy_5h_hard_cap: 92, agy_weekly_soft_cap: 85, agy_weekly_hard_cap: 95, codex_soft_cap: 80, codex_hard_cap: 92, reviewer_backend: "claude" };

    if (checking()) return;
    this.refresh(cx);
    cx.timer.every(60000, (cx) => this.refresh(cx));
  }

  refresh(cx) {
    const h = home();
    cx.spawn(async (cx) => {
      const [agyRaw, codexRaw, schedRaw] = await Promise.all([
        readTextFile(`${h}/.local/state/omarchy/agents/usage/agy.json`).catch(() => null),
        readTextFile(`${h}/.local/state/omarchy/agents/usage/codex.json`).catch(() => null),
        readTextFile(`${h}/.config/herd/scheduler.json`).catch(() => null),
      ]);

      const agy = parseJsonSafe(agyRaw);
      const codex = parseJsonSafe(codexRaw);
      const sched = parseJsonSafe(schedRaw);

      if (sched?.policy) this.policy = { ...this.policy, ...sched.policy };
      this.queuePending = Array.isArray(sched?.tasks)
        ? sched.tasks.filter((t) => t.status === "pending").length
        : 0;

      const agyLimits = agy?.limits ?? [];
      const s5 = agyLimits.find((l) => /5|session/i.test(l.label || l.title || ""));
      const wk = agyLimits.find((l) => /week/i.test(l.label || l.title || ""));
      this.agy5h = s5 && typeof s5.percent === "number" && (s5.resetsAt || s5.percent > 0) ? Math.round(s5.percent * 100) : null;
      this.agyWk = wk && typeof wk.percent === "number" && (wk.resetsAt || wk.percent > 0) ? Math.round(wk.percent * 100) : null;

      const cp = (codex?.limits ?? [])[0];
      this.codexPct = cp && typeof cp.percent === "number" ? Math.round(cp.percent * 100) : null;

      cx.notify();
    });
  }

  hint() {
    const mac = window()?.platform === "macos";
    const mod = { cmd: mac ? "⌘" : "Ctrl+", ctrl: mac ? "⌃" : "Ctrl+", shift: mac ? "⇧" : "Shift+", alt: mac ? "⌥" : "Alt+", option: mac ? "⌥" : "Alt+" };
    const b = keys().find((k) => k.section === "global" && k.action === "app.palette");
    const parts = b && b.keys.endsWith("--") ? [...b.keys.slice(0, -2).split("-"), "-"] : b?.keys.split("-");
    const key = parts && parts.map((p) => mod[p.toLowerCase()] ?? p.toUpperCase()).join("");
    return key ? `${key}  commands` : "commands";
  }

  render() {
    const t = theme();
    const space = spaces().find((s) => s.active);
    const list = agents();
    const needs = list.filter((a) => a.status === "blocked").length;
    const label = (icon, text) => h_flex().gap(6).items_center().child(svg(`mods/workspace-chrome/${icon}.svg`).size(13)).child(text);

    const backend = String(this.policy.reviewer_backend || "claude").toLowerCase();
    const agyText = this.agy5h != null
      ? `AGY 5h: ${this.agy5h}%${this.agyWk != null ? ` · Wk: ${this.agyWk}%` : ""}`
      : "AGY: n/a";
    const revText = backend === "codex"
      ? (this.codexPct != null ? `Codex: ${this.codexPct}%` : "Codex: -")
      : (backend === "gemini" ? "Rev: Gemini" : "Rev: Claude 5.5");

    const agyColor = pctColor(t, this.agy5h, this.policy.agy_5h_soft_cap, this.policy.agy_5h_hard_cap);
    const revColor = backend === "codex"
      ? pctColor(t, this.codexPct, this.policy.codex_soft_cap, this.policy.codex_hard_cap)
      : t.muted;

    return h_flex()
      .size_full()
      .px(14)
      .gap(14)
      .items_center()
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(11.8)
      .text_color(t.muted)
      .child(label(space?.machine ? "server" : "monitor", space?.machine ?? "This computer"))
      .when(Boolean(space?.branch), (el) => el.child(label("branch", space.branch)))
      .child(
        h_flex()
          .gap(6)
          .items_center()
          .child(div().size(6).rounded(3).bg(t.dim))
          .child(`${list.length} agents`)
          .when(needs > 0, (el) => el.child(div().text_color(t.blocked).child(`· ${needs} needs you`))),
      )
      .child(
        h_flex()
          .gap(10)
          .items_center()
          .child(div().text_color(agyColor).child(agyText))
          .child(div().text_color(revColor).child(revText))
          .when(this.queuePending > 0, (el) =>
            el.child(div().px(6).py(1).rounded(4).bg(t.raised).text_size(11).text_color(t.foreground).child(`Queue: ${this.queuePending}`)),
          ),
      )
      .child(div().flex_1())
      .child(
        h_flex()
          .id("herd-new-space-btn")
          .px(8)
          .h(20)
          .items_center()
          .rounded(5)
          .border(1)
          .border_color(t.accent + "55")
          .bg(t.accent + "1f")
          .text_size(11)
          .font_semibold()
          .text_color(t.accent)
          .cursor_pointer()
          .hover((s) => s.bg(t.accent + "33"))
          .on_click(() => openOverlay({ mod: "herd-launcher", kind: "dialog", width: 520, height: 340 }))
          .child("+ Herd Space"),
      )
      .child(div().id("palette").text_color(t.dim).cursor_pointer().on_click(() => run("app.palette")).child(this.hint()));
  }
}

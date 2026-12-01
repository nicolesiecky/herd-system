// A pane's header with Herd role badges for orchestrated panels:
//   { "tab": "active", "pane": { "header": { "content": { "mod": "pane-herd" } } } }
// Falls back cleanly to standard pane display when herd.role label is absent.

import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, terminals, props, run, theme, home, layout } from "herdr";

const HERD_ROLES = {
  orchestrator: { badge: "1 · ORCHESTRATOR", title: "Neon (Plan + Hydrogen)", primary: true },
  architect: { badge: "2 · ARCHITECT", title: "Gemini 4 Carbon (High)", primary: false },
  executor: { badge: "3 · EXECUTOR", title: "Hydrogen", primary: false },
  reviewer: { badge: "4 · REVIEWER", title: "Claude Sonnet 5.5 (High)", primary: true },
};

// Match the first visible tab frame, including the active child of a stack.
function paneFrame(node) {
  if (!node || node.hidden) return null;
  if (node.content?.tab && node.content.pane) return node.content.pane;
  let children = node.children ?? [];
  if (node.type === "stack") {
    const visible = children.filter(child => !child.hidden);
    children = [visible.find(child => child.id === node.active) ?? visible[0]];
  }
  for (const child of children) {
    const frame = paneFrame(child);
    if (frame) return frame;
  }
  return null;
}

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

function folder(cwd) {
  if (!cwd) return "";
  const h = home();
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

export default class Pane extends View {
  init() { this.hovered = false; }

  me() {
    return panes().find((p) => p.pane === props()?.pane);
  }

  button(t, id, iconName, command, args) {
    return div()
      .id(id)
      .p(3)
      .rounded(4)
      .text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        run(command, args);
      })
      .child(svg(`mods/pane-herd/${iconName}.svg`).size(14));
  }

  roleBadge(t, roleSpec) {
    const bg = roleSpec.primary ? (t.accent + "24") : t.raised;
    const fg = roleSpec.primary ? t.accent : t.foreground;
    return div()
      .flex_none()
      .px(6)
      .h(18)
      .flex()
      .items_center()
      .rounded(5)
      .bg(bg)
      .border(1)
      .border_color(roleSpec.primary ? (t.accent + "44") : t.border)
      .text_size(10)
      .font_semibold()
      .text_color(fg)
      .child(roleSpec.badge);
  }

  render(cx) {
    const t = theme();
    const p = this.me();
    if (!p) return div();
    const term = p.terminal ? terminals().find((x) => x.address === p.terminal) : null;
    const labels = term?.labels ?? {};
    const roleKey = labels["herd.role"];
    const roleSpec = roleKey ? HERD_ROLES[roleKey] : null;

    const defaultName = ((p.program?.agent || p.program?.shell) && p.program.name) || p.title || p.program?.name || "shell";
    const name = roleSpec
      ? (roleKey === "reviewer" && labels["herd.model"] ? labels["herd.model"] : roleSpec.title)
      : defaultName;

    const pic = icon(p.program, 14, t.dim);
    const st = p.status;
    const pane = p.pane;
    const bottom = paneFrame(layout())?.header?.position === "bottom";

    return h_flex()
      .id(`pane-head-${pane}`)
      .size_full()
      .px(10)
      .gap(8)
      .items_center()
      .bg(t.background)
      .when(bottom, el => el.border_t(1))
      .when(!bottom, el => el.border_b(1))
      .border_color(t.border)
      .text_size(12)
      .on_hover((hovered, cx) => { this.hovered = hovered; cx.notify(); })
      .on_click(() => run("pane.focus", { pane }))
      .when(Boolean(pic), (el) => el.child(pic))
      .when(Boolean(roleSpec), (el) => el.child(this.roleBadge(t, roleSpec)))
      .child(div().flex_none().truncate().max_w(260).font_medium().text_color(t.foreground).child(name))
      .child(div().flex_1().truncate().text_color(t.dim).child(folder(p.cwd)))
      .when(st === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
      .when(st === "blocked", el => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).child("Needs you")))
      .when(st === "done", el => el.child(div().size(7).flex_none().rounded(4).bg(t.done)))
      .when(this.hovered, el => el
        .child(this.button(t, `ph-r-${pane}`, "split-right", "pane.split", { direction: "right", pane }))
        .child(this.button(t, `ph-d-${pane}`, "split-down", "pane.split", { direction: "down", pane }))
        .child(this.button(t, `ph-z-${pane}`, p.zoomed ? "unzoom" : "zoom", "pane.zoom", { pane }))
        .child(this.button(t, `ph-x-${pane}`, "close", "pane.close", { pane })));
  }
}

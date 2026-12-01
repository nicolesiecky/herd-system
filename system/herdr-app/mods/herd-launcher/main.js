// Launcher dialog for spinning up a 2x2 4-panel Herd Space or Git Worktree Space.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { props, closeOverlay, theme, panes, pickFolder, exec, notify, checking, home } from "herdr";

export default class HerdLauncher extends View {
  init(_props, cx) {
    const h = home();
    const focusedCwd = panes().find((p) => p.focused)?.cwd;
    const defaultFolder = focusedCwd && focusedCwd !== h ? focusedCwd : `${h}/Work`;

    this.folder = defaultFolder;
    this.space = "";
    this.branch = "";
    this.ultra = false;
    this.busy = false;
    this.error = "";
    this.focusedField = "folder";

    this.folderInput = InputState.new({ value: this.folder, placeholder: "/path/to/project" });
    this.folderInput.on("change", (_e, cx) => { this.folder = this.folderInput.value(); this.error = ""; cx.notify(); });
    this.folderInput.on("focus", (_e, cx) => { this.focusedField = "folder"; cx.notify(); });
    this.folderInput.on("submit", (_e, cx) => this.launch(cx));

    this.spaceInput = InputState.new({ value: "", placeholder: "optional (defaults to folder name)" });
    this.spaceInput.on("change", (_e, cx) => { this.space = this.spaceInput.value(); this.error = ""; cx.notify(); });
    this.spaceInput.on("focus", (_e, cx) => { this.focusedField = "space"; cx.notify(); });
    this.spaceInput.on("submit", (_e, cx) => this.launch(cx));

    this.branchInput = InputState.new({ value: "", placeholder: "optional Git worktree branch (e.g. feat/auth)" });
    this.branchInput.on("change", (_e, cx) => { this.branch = this.branchInput.value(); this.error = ""; cx.notify(); });
    this.branchInput.on("focus", (_e, cx) => { this.focusedField = "branch"; cx.notify(); });
    this.branchInput.on("submit", (_e, cx) => this.launch(cx));

    this.handle = cx.focus_handle();
    if (!checking()) {
      this.handle.focus();
      this.folderInput.focus();
    }
  }

  close() {
    closeOverlay(props()?.overlay);
  }

  browse(cx) {
    if (this.busy || checking()) return;
    cx.spawn(async (cx) => {
      const picked = await pickFolder({ prompt: "Choose Project Folder" }).catch(() => null);
      if (picked) {
        this.folder = picked;
        this.folderInput.set_value(picked);
        this.error = "";
        cx.notify();
      }
    });
  }

  launch(cx) {
    if (this.busy || checking()) return;
    const folder = this.folder.trim();
    if (!folder) {
      this.error = "Project folder is required.";
      cx.notify();
      return;
    }
    this.busy = true;
    this.error = "";
    cx.notify();

    const ctl = `${home()}/.local/bin/herd-ctl`;
    const space = this.space.trim();
    const branch = this.branch.trim();
    const args = branch
      ? ["worktree", "new", branch, "--cwd", folder, ...(space ? ["--space", space] : []), ...(this.ultra ? ["--ultra"] : [])]
      : ["bootstrap", "--folder", folder, ...(space ? ["--space", space] : []), ...(this.ultra ? ["--ultra"] : [])];

    cx.spawn(async (cx) => {
      try {
        const res = await exec(ctl, args, { timeout: 120_000 });
        if (res.code !== 0) {
          this.error = (res.stderr || res.stdout || `herd-ctl exited ${res.code}`).trim();
          this.busy = false;
          cx.notify();
          return;
        }
        this.busy = false;
        this.close();
        notify({
          title: "Herd Space ready",
          body: `${branch ? `Worktree ${branch}` : folder} (${this.ultra ? "Claude Opus 5.5" : "Claude Sonnet 5.5"})`,
          level: "success",
        });
      } catch (err) {
        this.error = String(err);
        this.busy = false;
        cx.notify();
      }
    });
  }

  fieldBox(t, label, inputState, fieldName, rightEl = null) {
    return v_flex()
      .gap(4)
      .child(div().text_size(11.5).font_medium().text_color(t.muted).child(label))
      .child(
        h_flex()
          .gap(8)
          .items_center()
          .child(
            Input.new(inputState)
              .flex_1()
              .h(32)
              .px(10)
              .items_center()
              .rounded(6)
              .border(1)
              .border_color(this.focusedField === fieldName ? t.accent : t.input)
              .bg(t.background)
              .text_color(t.foreground),
          )
          .when(Boolean(rightEl), (el) => el.child(rightEl)),
      );
  }

  render(cx) {
    const t = theme();
    const browseBtn = h_flex()
      .id("hl-browse")
      .h(32)
      .px(12)
      .items_center()
      .rounded(6)
      .border(1)
      .border_color(t.input)
      .bg(t.raised)
      .text_size(12)
      .text_color(t.foreground)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.browse(cx))
      .child("Browse…");

    const effortBtn = (label, active, onClick) =>
      h_flex()
        .id(`hl-effort-${label.toLowerCase()}`)
        .h(28)
        .px(12)
        .items_center()
        .rounded(6)
        .border(1)
        .border_color(active ? t.accent : t.input)
        .bg(active ? t.accent + "24" : t.raised)
        .text_size(11.5)
        .font_semibold()
        .text_color(active ? t.accent : t.muted)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click(onClick)
        .child(label);

    return v_flex()
      .id("herd-launcher")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          cx.stop_propagation();
          this.close();
        } else if (e.key === "enter") {
          cx.stop_propagation();
          this.launch(cx);
        }
      })
      .size_full()
      .p(18)
      .gap(12)
      .rounded(8)
      .bg(t.popover)
      .text_size(13)
      .child(
        h_flex()
          .items_center()
          .justify_between()
          .child(div().text_size(15).font_semibold().text_color(t.foreground).child("New Herd Space (4 Panels)"))
          .child(div().text_size(11).text_color(t.dim).child("Ctrl+Shift+H · Esc")),
      )
      .child(this.fieldBox(t, "Project Folder", this.folderInput, "folder", browseBtn))
      .child(this.fieldBox(t, "Space Name", this.spaceInput, "space"))
      .child(this.fieldBox(t, "Git Worktree Branch (optional)", this.branchInput, "branch"))
      .child(
        h_flex()
          .items_center()
          .justify_between()
          .pt(2)
          .child(div().text_size(12).text_color(t.muted).child("Panel 4 Claude Reviewer Effort"))
          .child(
            h_flex()
              .gap(6)
              .child(effortBtn("Sonnet (High)", !this.ultra, (_e, cx) => { this.ultra = false; cx.notify(); }))
              .child(effortBtn("Opus (ULTRA)", this.ultra, (_e, cx) => { this.ultra = true; cx.notify(); })),
          ),
      )
      .when(Boolean(this.error), (el) =>
        el.child(div().text_size(11.5).text_color(t.blocked).truncate().child(this.error)),
      )
      .child(div().flex_1())
      .child(
        h_flex()
          .justify_end()
          .gap(8)
          .text_size(12)
          .child(
            h_flex()
              .id("hl-cancel")
              .h(32)
              .px(14)
              .items_center()
              .rounded(7)
              .border(1)
              .border_color(t.input)
              .bg(t.raised)
              .text_color(t.foreground)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover))
              .on_click(() => this.close())
              .child("Cancel"),
          )
          .child(
            h_flex()
              .id("hl-launch")
              .h(32)
              .px(16)
              .gap(6)
              .items_center()
              .rounded(7)
              .bg(t.solid)
              .text_color(t.solid_foreground)
              .font_semibold()
              .cursor_pointer()
              .hover((s) => s.opacity(0.9))
              .on_click((_e, cx) => this.launch(cx))
              .when(this.busy, (el) => el.child(div().frames(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"], 90)))
              .child(this.busy ? "Launching 4 panels…" : "Launch 4-Panel Space"),
          ),
      );
  }
}

import { surface, column, row, lcd, keys, canvas, keyboard, drawingTools } from "../src/surface.mjs";

export const PRIVATE_VIEW_KINDS = ["choices", "secret-role", "drawing", "keypad"];

/** Older public packets use the same hardware and suspension gate as explicit surfaces.
 * The adapter is local to the browser: it does not change the game's packet or wire events. */
export function privateSurface(view, { id, state = {}, selectedDial = 0, choicePage = 0, palettePage = 0 } = {}) {
  const choices = view.kind === "choices" ? (view.choices || []).slice(0, 12) : view.choices || [];
  // Generic choices have a documented twelve-key limit. Older roles have no such limit;
  // page them locally so the surface's key budget never drops a game's action.
  const pages = Math.max(1, Math.ceil(choices.length / 12)), page = Math.max(0, Math.min(pages - 1, choicePage));
  const visible = choices.slice(page * 12, (page + 1) * 12);
  const choiceKeys = () => {
    const tray = keys(visible.map((c, i) => ({
      id: "choice-" + (page * 12 + i), label: String(c.label || c.id), event: c.event || (view.kind === "choices" ? "choice" : undefined),
      payload: { target: c.id }, disabled: !!view.submitted,
    })), { shape: "tile", columns: visible.length <= 4 ? 2 : 3 });
    return pages === 1 ? tray : column([tray, keys([
      { id: "choices-prev", icon: "back", event: "private-choice-page", payload: { page: page - 1 }, disabled: page === 0 },
      { id: "choices-next", icon: "next", event: "private-choice-page", payload: { page: page + 1 }, disabled: page === pages - 1 },
    ], { shape: "tile", columns: 2, size: 76 })]);
  };
  let root;
  if (view.kind === "choices") {
    root = column([
      lcd({ title: view.title || "Choose", text: view.text || "", sub: view.submitted ? view.status || "Your choice is in." : "" }),
      ...(choices.length ? [choiceKeys()] : []),
    ]);
  } else if (view.kind === "secret-role") {
    root = row([
      lcd({ id: "private-role", title: "Your private role", text: view.role || "Player", sub: view.clue || "", secret: true, cover: "Hold to view" }),
      column([
        lcd({ title: view.title || "", text: view.text || "", sub: [view.submitted ? "Your choice is saved." : "", pages > 1 ? `Page ${page + 1} / ${pages}` : ""].filter(Boolean).join(" · ") }),
        ...(choices.length ? [choiceKeys()] : []),
      ]),
    ]);
  } else if (view.kind === "drawing") {
    const artist = !!view.artist && view.phase === "play";
    const guess = !view.artist && view.phase === "play" && !view.submitted;
    const colors = view.colors || [], palettePages = Math.max(1, Math.ceil(colors.length / 8));
    const inkPage = Math.max(0, Math.min(palettePages - 1, palettePage));
    // Keep stable ink IDs across pages, and reserve Clear on every page. Each tray stays
    // well below the surface key budget even when the older packet has hundreds of inks.
    const tools = drawingTools({ colors: colors.slice(inkPage * 8, (inkPage + 1) * 8), undo: false })
      .map(k => k.tool === "color" ? { ...k, id: "ink-" + (inkPage * 8 + Number(k.id.slice(4))), selected: inkPage === 0 && k.selected } : k);
    if (palettePages > 1) tools.push(
      { id: "inks-prev", icon: "back", event: "private-ink-page", payload: { page: inkPage - 1 }, disabled: inkPage === 0 },
      { id: "inks-next", icon: "next", event: "private-ink-page", payload: { page: inkPage + 1 }, disabled: inkPage === palettePages - 1 },
    );
    const display = lcd({ title: view.title || "", text: view.artist ? "DRAW: " + (view.prompt || "") : view.text || "",
      sub: [guess ? view.text : "", typeof view.feedback === "string" ? view.feedback : "", artist && palettePages > 1 ? `Page ${inkPage + 1} / ${palettePages}` : ""].filter(Boolean).join("\n"), entry: guess });
    root = column([
      guess ? row([display,canvas({ id: "private-paper", enabled: false, weight: .35 })],{ size: 116 }) : {...display,size:116},
      ...(guess ? [keyboard({ charset: "text", maxLength: 48, submit: { event: "guess", label: "GUESS" } })]
        : [row([
          canvas({ id: "private-paper", enabled: artist }),
          ...(artist ? [keys(tools, { shape: "round", columns: 2, size: 150 })] : []),
        ])]),
    ]);
  } else if (view.kind === "keypad") {
    const fragment = view.fragment;
    const clue = fragment?.type === "sequence" ? fragment.order.map((g, i) => `${i + 1}. ${g}`).join("   ")
      : fragment?.pairs ? fragment.pairs.map(p => `${p.glyph} = ${p.digit}`).join("   ") : "";
    root = column([
      lcd({ size: view.phase === "play" ? 132 : undefined,
        title: [view.title, clue ? fragment?.type === "sequence" ? "Symbol order" : "Your codebook" : ""].filter(Boolean).join(" · "),
        text: clue || view.text || "", sub: clue ? view.text || "" : "" }),
      ...(view.phase === "sync" ? [keys([{ id: "private-pulse", label: "HOLD", button: 0, color: "#d93a3f" }], { shape: "round" })]
        : view.phase === "play" ? [row([
          keys(Array.from({ length: 4 }, (_, index) => ({ id: "dial-" + index, label: `${index + 1}: ${state?.dials?.[index] ?? 0}`,
            event: "select", payload: { index }, selected: index === selectedDial, color: "#ffd166" })), { shape: "screen", columns: 2, weight: 1 }),
          keys([
            ...[1,2,3,4,5,6,7,8,9].map(value => ({ id: "digit-" + value, label: String(value), event: "dial", payload: { index: selectedDial, value } })),
            { id: "private-back", icon: "back", event: "private-back" },
            { id: "digit-0", label: "0", event: "dial", payload: { index: selectedDial, value: 0 } },
            { id: "private-open", label: "OPEN", event: "submit", color: "#2f9b55" },
          ], { shape: "tile", columns: 3, weight: 1.5 }),
        ])] : []),
    ]);
  } else return null;
  return surface({ id: id || "private/" + view.kind, root });
}

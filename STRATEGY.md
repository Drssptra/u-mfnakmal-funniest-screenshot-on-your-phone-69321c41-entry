# Strategy — Snack Delivery

The judge picks, pairwise, the screenshot that is funniest and most
obviously a genuine, unstaged phone screen, with the joke landing on
first look and staying readable at a glance.

## The joke

A WhatsApp chat with Mom, escalating in thirteen short bubbles:

- "Are you awake?" / "unfortunately yes" — instant, relatable setup.
- "Your father is locked in the bathroom." — the situation.
- "call a locksmith?" / "He has his phone." / "then tell him to
  unlock the door" / "He says the door is stuck." — every sensible
  rescue step fails in one line each.
- "Also, he wants snacks." / "Pass them under the door." — the
  escalation turns absurd; Mom treats it as logistics.
- "MOM." / "He says thank you." / "is he out??" — the kid still
  thinks this is a rescue.
- "No. He has snacks now." — punchline in the last bubble, and the
  header says Mom is still typing. There is always more.

The humour is in the situation and the timing, not a caption: each
bubble is short enough to read at thumbnail size, and the deadpan
timestamps (7:42 to 7:48 AM) sell that this all happened in six
minutes before breakfast.

## Looking captured, not composed

- Full phone chrome: dark-teal status bar (7:48, notification dots,
  signal bars, 5G, battery at 9% in red), teal app bar with back
  arrow, avatar, "Mom / typing...", video and phone icons, overflow
  dots.
- Beige chat wallpaper with a faint speckle, white incoming and
  pale-green outgoing bubbles with tails, soft shadows, a TODAY date
  pill, per-message timestamps, and blue double-ticks on sent
  messages.
- Bottom input row: smiley, "Message" placeholder, paperclip,
  camera, and the green microphone button, plus a home indicator.
- Portrait 640x1024 — as tall as the 1024x1024 gate allows while
  keeping bubble text large (25px) and crisp.

## Implementation

No image assets and no network: `main.ts` draws everything with a
supersampled signed-distance rasteriser, a stroke font defined in
code (Chaikin-smoothed polylines, condensed like a phone sans), and
a hand-rolled PNG encoder (zlib deflate + CRC32). It self-checks the
PNG signature, dimensions, and the 1 MiB cap before writing
`entry.png` to `$MAKEFUN_OUTPUT_DIR` (default `output/`).

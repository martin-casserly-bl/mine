# mine

Try and claim the button.

A "useless machine" around the word **UNCLAIMED**: one big physical button. Press it and it becomes `CLAIMED`.
After a hidden, random delay the machine wakes up and flicks the button back to `UNCLAIMED`.

## Planned stack

- **Backend:** Node.js with TypeScript
- **Frontend:** vanilla JavaScript with TypeScript (no framework)

Neither is set up yet.

## What exists so far

A standalone front-end prototype in [`prototype/index.html`](prototype/index.html). It is a single file (HTML, CSS and JS) with no dependencies. Open it directly in a browser.

- **Chronograph:** a `HH:MM:SS.cc` timer counts how long the button has been unclaimed in a row.
- **Streaks:** the last streak and the longest streak are saved in `localStorage`.
- **Claimed state:** the button is pressed down and the timer stops. A hidden countdown of 2.5–12 s starts.
- **Reset:** a mechanical arm flicks the button back and the timer restarts from zero. Each reset picks one of four behaviours: quick flick, hesitant, fake-out, double tap.
- **Sound:** synthesised with the Web Audio API (no audio files). A mute button is in the corner (key `M`).

For three playful, standalone ways to assemble a username, open [`prototype/username-lab.html`](prototype/username-lab.html).
For three keyboard-based alternatives, open [`prototype/keyboard-lab.html`](prototype/keyboard-lab.html).

### Tuning

Timings, arm travel and volume are in the `CONFIG` object in the script. Query parameters help when testing:

- `?delay=1500` sets a fixed wait in ms instead of the random one
- `?behavior=flick|hesitant|fakeout|doubleTap` forces one behaviour

## Next steps

- Set up the Node.js + TypeScript backend.
- Move the prototype into a TypeScript frontend project.

# stillfresh

Demo videos recorded from a steps file in your repo, and a check that says when they are out of date.

A demo video goes stale without a sound: a button moves, a label changes, and the video on the
landing page still shows last spring. stillfresh keeps the demo as a small JSON file. It plays the
steps in a real Chromium and writes the video, then plays them again to keep one picture per step.
Later the check plays the same steps, compares the pictures, and names the steps that look different:

```text
region-snap (en)
  same     page
  same     start
  CHANGED  lock the region: 0.35% of the picture, 567x39 at 392,113 -> demo/.stillfresh/changed/…
  CHANGED  hide personal data: 0.43% of the picture, 575x39 at 384,113 -> demo/.stillfresh/changed/…
  CHANGED  capture: 0.36% of the picture, 567x39 at 392,113 -> demo/.stillfresh/changed/…
  same     result
  The video is out of date. Record it again: stillfresh record demo/demo.json
```

That is a real run with the paths shortened: one toolbar button had been given its missing colour.

It works for web pages and for unpacked Chrome extensions, in one or more caption languages.

## Start

Not on npm yet. From a clone of this repo, with Node 22.18 or later:

```bash
npm ci
npm run browsers        # Chromium and a small ffmpeg, in Playwright's own folder
npm link                # puts "stillfresh" on the PATH
```

Then, in your project:

```bash
stillfresh init         # writes demo/demo.json and demo/page.html: a demo that works, to change
stillfresh record       # writes demo/orders.webm and its poster demo/orders.png
stillfresh check        # 0: up to date, 1: out of date, 2: cannot tell
```

Commit the demo folder, `.stillfresh` included; those are the pictures the check compares with.

## The demo file

```json
{
  "name": "orders",
  "page": "page.html",
  "steps": [
    { "name": "orders", "caption": "Every order on one page", "hold": 1.6 },
    { "name": "search", "click": "#search", "type": "jamie", "caption": "Type a name to find one" },
    { "name": "refund", "click": "#order-1042 button", "waitFor": "dialog[open]", "zoom": 1.5, "zoomOn": "dialog" }
  ]
}
```

| Key | Meaning |
| --- | --- |
| `name` | Names the video: `orders.webm`, or `orders.en.webm` when captions have languages |
| `page` | A page next to the demo file, served on 127.0.0.1 while the demo plays |
| `root` | The folder to serve, when the page needs more than its own folder |
| `url` | Instead of `page`: an app that is already running, such as `http://localhost:3000` |
| `extension` | The folder of a built, unpacked extension |
| `viewport`, `size` | Size of the page and of the video; both 1280x720 unless you say otherwise |
| `mask` | Selectors of parts that differ on every run, such as a clock |

A step does these things in this order, each only when it is given:

| Key | Meaning |
| --- | --- |
| `caption` | Text below the page, or one text per language: `{ "en": "…", "vi": "…" }` |
| `goto` | Opens another page; `extension:popup.html` opens a page of the extension |
| `worker` | JavaScript for the extension's service worker, with the current tab as `tab` |
| `scroll` | Scrolls to an element |
| `move`, `click` | Moves the pointer to an element, and clicks it. `at: [x, y]` picks a point in it |
| `type`, `press` | Types text; presses a key such as `Enter` |
| `waitFor` | Waits until an element is visible |
| `download`, `showDownload` | Waits for the file a click saves; shows that picture in a later step |
| `zoom`, `zoomOn` | Moves the camera closer, for this step |
| `poster` | Takes the poster at this step; otherwise at the last one |
| `hold` | Seconds to stay; 1.5 unless you say otherwise |

Selectors are [Playwright's](https://playwright.dev/docs/other-locators). A demo file can run
JavaScript in the browser it plays in, so treat it like any other script of the repo.

## Extensions

Nothing can press the button in Chrome's toolbar for you, and that click is what gives an extension
the current tab (`activeTab`). stillfresh calls a function of the service worker instead, and loads a
temporary copy of the extension that may read every site. Your build is not changed. What a user has
to click first is therefore not tested by a demo.

## Checking in CI

Record the video where it is checked. To check it on GitHub's runners, record it there too, in a
workflow you start by hand that uploads the demo folder, and commit that folder.

Computers draw the same page a little differently, even with the same system. This is what the
example of this repo gave on 28 December 2026:

| Recorded on | Checked on | Result |
| --- | --- | --- |
| a GitHub Ubuntu runner | two other Ubuntu runners | up to date, both |
| a GitHub Windows runner | two other Windows runners | up to date, both |
| a Windows 11 laptop | a GitHub Windows runner | 4 of 5 steps reported, 0.01% of the picture each |

On another operating system the check does not compare at all; it stops with exit code 2.

## Good to know

- The video is WebM (VP9). A page can play it in a `<video>` element. A README on GitHub cannot, so
  link its poster to the page that does.
- The page runs in real time while its frames are taken. On a slow machine a message that goes away
  by itself is therefore seen for a shorter time in the video.
- A page that changes by itself can look different from one play to the next. The check plays the steps
  a second time before it reports one, and `record` plays them once more and names the steps that are
  not steady. That makes a recording take about three times as long as the demo.
- During `hold` the video shows a still frame, so an animation on the page does not play there.
- The check compares pictures, not videos: it does not see a change between two steps.
- Colours may be 12 of 255 off per channel before a pixel counts as different.
- A newer Chromium can draw text a little differently. The check then says that the version changed.

## License

MIT

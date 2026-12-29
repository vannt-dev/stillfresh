# stillfresh

Demo videos recorded from a steps file in your repo, and a check that says when they are out of date.

![A recorded demo: an order is found by name and refunded, with a caption below each step](examples/orders/orders.gif)

That is [this file](examples/orders/demo.json), played and recorded on a GitHub runner.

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

With Node 22.18 or later:

```bash
npm install --global @vannt-dev/stillfresh
stillfresh browsers     # Chromium and a small ffmpeg, in Playwright's own folder
```

Then, in your project:

```bash
stillfresh init         # writes demo/demo.json and demo/page.html: a demo that works, to change
stillfresh record       # writes demo/orders.webm, demo/orders.gif and the poster demo/orders.png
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
| `also` | Formats to write next to the WebM file: `["mp4", "gif"]`, or one of them |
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

All formats come from the same play. The MP4 is H.264 at the size of the video, for places that do
not take WebM. The GIF has ten pictures a second and is at most 800 wide, and a README on GitHub shows
it in place; the one of the example is about 300 KB for 12 seconds. The browser writes both, so no
other program has to be installed.

Selectors are [Playwright's](https://playwright.dev/docs/other-locators). A demo file can run
JavaScript in the browser it plays in, so treat it like any other script of the repo.

## Extensions

Nothing can press the button in Chrome's toolbar for you, and that click is what gives an extension
the current tab (`activeTab`). stillfresh calls a function of the service worker instead, and loads a
temporary copy of the extension that may read every site. Your build is not changed. What a user has
to click first is therefore not tested by a demo.

On macOS the copy also keeps only the texts in the language of the captions, because Chromium takes its
language from the system there.

## Checking in CI

```bash
stillfresh workflow     # writes .github/workflows/demo-video.yml
```

The workflow plays the demo on every pull request and fails when the video is out of date; the
pictures of the steps that changed are kept with the run. Start it by hand (Actions, demo video, Run
workflow) and it records the video again, pushes it to a branch, and gives you the link that opens
the pull request. It does not open one itself, because GitHub runs no checks on a pull request that a
workflow opens. The job that runs the code of your repo cannot write to it; the one that pushes only
applies the recorded files.

An Ubuntu runner has few fonts. If symbols of your page come out as empty boxes in the video, change
`runs-on` to `windows-2025`; the rest of the workflow works there too.

Record the video on the system where it is checked. A computer and a runner with the same system draw
a page alike, as long as they have the same fonts. This is what the example of this repo gave on 28 and
29 December 2026:

| Recorded on | Checked on | Result |
| --- | --- | --- |
| a GitHub Ubuntu runner | two other Ubuntu runners | up to date, both |
| a GitHub Windows runner | two other Windows runners | up to date, both |
| a Windows 11 laptop | two GitHub Windows runners | up to date, both |

On another operating system the check does not compare at all; it stops with exit code 2.

## Good to know

- The WebM file is VP9, which a page plays in a `<video>` element. In a README on GitHub, use the GIF.
- The page runs in real time while its frames are taken. On a slow machine a message that goes away
  by itself is therefore seen for a shorter time in the video.
- A page that changes by itself can look different from one play to the next. The check plays the steps
  a second time before it reports one, and `record` plays them once more and names the steps that are
  not steady. A recording therefore takes several times as long as the demo, and longest on a runner: 13
  seconds of region-snap in two languages took 7 minutes on Windows.
- During `hold` the video shows a still frame, so an animation on the page does not play there.
- The check compares pictures, not videos: it does not see a change between two steps.
- Pages are drawn without the graphics card, so that every machine draws them alike. A page that needs
  one, such as a 3D scene, plays slowly.
- Colours may be 12 of 255 off per channel before a pixel counts as different.
- A newer Chromium can draw text a little differently. The check then says that the version changed.

## Development

```bash
npm ci
npm run browsers
npm test                # tests that play a demo are skipped when there is no browser
```

## License

MIT

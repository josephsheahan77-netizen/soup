# Soups & Tunes brand guide

One look everywhere: the app, the reminder page, signs, social posts, anything new.
If something new doesn't follow these rules, change the new thing, not the rules.
(To change a rule, change it here first, then everywhere.)

## The feel
An independent local food and music paper, not a software app. Warm, plain-spoken, a little editorial.
Generous: information only. No ratings, no reviews, nobody pays for position.

## What never changes (all year, every page)
| | |
|---|---|
| **Name** | Gorge Bowl, part of Soups & Tunes. Tagline: *Soups & tunes around the Gorge*. |
| **Logo** | The steaming bowl (`icons/mark.svg`) beside the name. Don't redraw, recolor or stretch it. |
| **Headings** | Fraunces, 600–700. Soup names, show names, page titles, big numbers. |
| **Everything else** | Work Sans, 400–600. Small labels in capitals with wide letter spacing (restaurant names, "SEEING A SOUP BOARD?"). |
| **Text color** | Near-black `#141414`; softer `#4a4a44` for small print. Never colored body text. |
| **Corners** | 4 px on buttons, fields and tags; 6 px on cards and panels. No pill shapes, nothing rounder. |
| **Header** | Your photo (or the season color) with the name over it, text tabs under a thin line, one accent-colored rule along the bottom. |
| **Icons** | Line icons only (speaker, share). No emoji in navigation or buttons. |

Files: fonts and these values live in `brand/brand.css`. Every page links it first.

## What changes with the seasons
Only colors and the header photo. Layout, fonts and wording stay put.

| Season | Dates | Header | Accent (buttons) | Highlight | Background |
|---|---|---|---|---|---|
| Fall | Sep 22 – Dec 20 | Olive `#3d4226` | Burnt orange `#b5521a` | Harvest gold `#d99a2b` | Cream `#f8efdf` |
| Winter | Dec 21 – Mar 19 | Slate blue `#2f4256` | Evergreen `#2e5a47` | Frost blue `#8fa7ba` | Ivory `#f3f0e8` |
| Spring | Mar 20 – Jun 20 | Deep sage `#4c6848` | New leaf `#4f7f32` | Pale yellow `#ecd56a` | Pale sage `#f5f7ec` |
| Summer | Jun 21 – Sep 21 | Deep aqua `#1d6f7a` | Cool aqua `#0e7480` | Pale lemon `#f4e47a` | Fresh white `#f7fcfc` |

- Colors drift into the next season over the last 3 weeks, so there's never a sudden jump.
- The header photo changes on the first day of the season. December always shows the ornaments.
- All of this lives in **one file**, `brand/season.js`. Change a color or add a photo there and every page follows.
- Every accent must keep white text readable (contrast 4.5:1 or better). Check before changing one.

## Photos
- Only your own photos (or ones a local gave you permission to use). Never stock, never AI-made.
- Header photos: wide, with sky or open space at the top (the name sits on the lower part).
  Save at about 900 px wide, under ~150 KB, in `photos/`, named like `spring-balsamroot.jpg`.
- Each has a short caption: "Cover · First snow".
- Now: fall maple, winter snow, December ornaments, spring balsamroot, summer river (the river view and the balsamroot are two crops of one photo).

## Words
- Short, friendly, local. "What's the soup today?" not "Discover today's culinary offerings."
- Say what to do: "Post it", "Different soup?", "Not every day anymore?"
- Same words in every season. (The look changes; the voice doesn't.)
- No hype, no exclamation-point marketing, no complaints, no comparisons between restaurants.

## Printed things (signs, flyers, cards)
- Use the brand's fixed colors, not a season, so they can stay up all year:
  olive `#3d4226` band, burnt orange `#b5521a` rule, cream `#f8efdf` ground, near-black text.
- Fraunces + Work Sans, the bowl logo, square-ish corners. Start from `qr/gorge-bowl-sign.png` / `.pdf`.
- Always print the address (soupsandtunes.com/gorge) under any QR code.

## Building something new? Checklist
1. Link `brand/brand.css` (and `brand/season.js` if it should follow the seasons).
2. Use the `st-` pieces in brand.css (`st-btn`, `st-card`, `st-field`, `st-kicker`, `st-link`) before inventing new ones.
3. No new fonts, no new colors outside the season table, no pills, no emoji icons.
4. Look at it next to the app on a phone. If it looks like a different company made it, fix it.

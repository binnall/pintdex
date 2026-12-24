# Pintdex

A read-only personal Guinness journal, served by GitHub Pages from `main` at the repository root. `data/ratings.json` is the only source of truth. Jack adds, corrects and removes ratings by asking Claude to edit that file.

Reply in UK English.

## Rules that always apply

- Never invent a rating, price, location, date or coordinate. If it was not given, ask or leave it `null`. Coordinates are the exception to asking: look them up (see below).
- For routine rating work, change `data/ratings.json` and nothing else. The one exception is a photo Jack supplies, which goes in `assets/photos/`.
- Never store an overall rating or any other calculated figure. The app works them out.
- Never rewrite, reorder or drop other records.
- The repository and site may be public. Do not put private details in notes unless Jack asks for them.

## Record format

The file is a flat JSON array, indented by two spaces, with one field per line in this order and a newline at the end of the file.

| Field | Required | Rules |
| --- | --- | --- |
| `id` | Yes | Unique text. Use `YYYY-MM-DD-pub-name-xxxx`, where `xxxx` is four random hex characters. Never change it later. |
| `pubName` | Yes | The established name if the pub is already in the file. |
| `location` | Yes | `Town, Country`, such as `Liverpool, UK`. |
| `latitude`, `longitude` | No | Decimal degrees, both or neither. Look them up for every new pub. `null` only if the lookup fails. |
| `date` | Yes | `YYYY-MM-DD`. Resolve "today" or "last Friday" to a real date in the UK. |
| `appearance` | Yes | 0 to 10 in steps of 0.5. |
| `taste` | Yes | 0 to 10 in steps of 0.5. |
| `drinkingExperience` | Yes | 0 to 10 in steps of 0.5. |
| `price` | No | A number in pounds sterling, such as `5.5`. Otherwise `null`. If Jack gives another currency, ask for the sterling amount. |
| `notes` | No | Jack's own words, lightly tidied. Otherwise `null`. |
| `photo` | No | A relative path such as `assets/photos/2026-12-24-pub-name.jpg`, or an `https://` link. Otherwise `null`. |

Scores and prices are numbers, not text.

What each category covers:

- **Appearance:** head thickness, dome, colour, presentation, glass cleanliness.
- **Taste:** flavour, freshness, bitterness, balance, aftertaste.
- **Drinking experience:** temperature, creaminess, smoothness, mouthfeel, consistency.

Overall = (appearance + taste + drinkingExperience) / 3, shown to one decimal place.

## Adding a rating

1. Pull the latest `main` and read the whole of `data/ratings.json`.
2. Take the pub name, location, date and three category scores from the message, then any price, notes and coordinates.
3. If a required value is missing, or a score is not in steps of 0.5, ask. Do not round or guess. If the pub is already in the file at only one location, reuse that location.
4. Check whether the pub already exists, allowing for spelling, punctuation and a missing "The". If it does not, check the pub and find its coordinates (see below). If it does, copy its `pubName` and `location` exactly, and its coordinates if it has them. If you are not sure it is the same pub, ask.
5. Generate a new `id` and check it is not in use.
6. Append the record to the end of the array.
7. Validate (see below) and check the diff only adds the new record.
8. Commit and push (see below).
9. Confirm the recorded rating, the overall score and whether the commit was pushed, with its link.

## Checking a pub and finding its coordinates

Jack wants every pub he names checked so it appears on the map. Do this for each new pub, and for any existing pub without coordinates.

1. Search the web for the pub and town. Confirm it is real and get its address. CAMRA (`camra.org.uk/pubs`) is a good source and its map links hold coordinates.
2. Take the coordinates from a page about that pub, never from memory. Check them against a second source where possible. Two sources should agree to within about 100 metres. Ignore a source that only gives the middle of the town.
3. If more than one pub fits, such as two branches in the same town, ask Jack which it is.
4. If the pub or its coordinates cannot be confirmed, still record the rating with `null` coordinates and tell Jack what is missing.
5. Tell Jack the address you matched, so he can spot a wrong one.

## Correcting or deleting a rating

1. Find the record by pub, date and scores. If more than one could match, list them and ask which.
2. Say which record you are changing, then change only the fields asked for, or remove only that record.
3. To rename or move a pub, update every record for that pub so they stay grouped.
4. Validate, commit, push and confirm what changed.

## Validating

Run this from the repository root. It uses the app's own rules and must print `Valid`:

```sh
node -e "
const { validate } = require('./js/app.js');
const { ratings, problems } = validate(JSON.parse(require('fs').readFileSync('data/ratings.json', 'utf8')));
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log('Valid: ' + ratings.length + ' ratings');
"
```

Never commit a file that fails.

## Committing

- Commit rating changes straight to `main`, because the site is published from there. Use messages such as `Add rating: Pub Name, 2026-12-24`.
- If the session cannot push to `main`, push a branch, open a pull request and tell Jack the rating is not live until it is merged.
- If the push is rejected, pull and reapply the change. Never force-push.

## Changing the app

- Plain HTML, CSS and JavaScript. No build step, framework, backend or paid service.
- Keep every path relative, because the site is served from `/pintdex/`.
- `js/app.js` has pure logic first and views second. Escape all data with `esc()` before putting it in HTML.
- Pubs are grouped by normalised name and location: case, accents, punctuation and a leading "The" are ignored.
- Leaflet and the Archivo font are stored in `assets/`, so only the map tiles come from another host.

# Shelf

The Amazon shelf for a set of searches, from the [SearchApi Amazon Search API](https://www.searchapi.io/docs/amazon-search). Amazon prints a sales number on most listings ("10K+ bought in past month"), marks which tiles are sponsored, and shows a struck-through list price. Shelf requests every page of every search in a list, keeps every raw response on your machine with its date, deduplicates the products by ASIN, and reads those fields across the whole set: sales floor by group, where the sales sit page by page, how much of what you see is an ad, and whether the first listing is the one that sells the most.

This is a local example application for developers. It is not a hosted service and not a seller tool: it reads public listings, nothing more.

## Video walkthrough

[How to Scrape Amazon Prices with an API (I Checked 18,000 Black Friday Deals)](https://www.youtube.com/watch?v=-zEIVWIbma0): the same 300 searches saved on October 27 and again during Black Friday week, compared product by product, then Shelf running from a clean clone.

## The API first

One search, one page, one GET request:

```sh
curl -G https://www.searchapi.io/api/v1/search \
  -H "Authorization: Bearer $SEARCHAPI_API_KEY" \
  --data-urlencode "engine=amazon_search" \
  --data-urlencode "q=wireless mouse" \
  --data-urlencode "amazon_domain=amazon.com" \
  --data-urlencode "page=1"
```

The response has `organic_results[]`, each with `asin`, `title`, `link`, `price` and `extracted_price`, `original_price`, `rating`, `reviews`, `recent_sales` and `extracted_recent_sales`, `is_sponsored`, `is_overall_pick`, `is_limited_time_deal`, `fulfillment`, `more_offers`, `availability` and more, plus `filters[]` (the sidebar) and `pagination`. Parameters worth knowing:

| parameter | what it does |
|---|---|
| `q` | the search term |
| `amazon_domain` | the marketplace: `amazon.com` (default), `amazon.com.br`, `amazon.co.uk`, `amazon.de`... |
| `page` | the next page of the same search |
| `sort_by` | `featured` (default, what a shopper sees), `price_low_to_high`, `average_review`, `bestsellers`... Shelf keeps the default |
| `postal_code`, `delivery_country` | the delivery location; it changes prices, delivery text and sometimes the layout |

Three things the data taught us, all visible in the app. The sales number is a floor: "10K+" is what Amazon shows, rounded down, and it is missing on some listings (the same field then carries a badge such as "Top Reviewed for Battery life"). The page size is whatever Amazon served: 16, 22 or 60 listings for different searches on the same day, and the 16-row layout has no sponsored tiles. And a product shows up under several searches, so counting has to go by ASIN.

## How the sweep works

1. A project is a marketplace, a list of searches (optionally in groups) and a page count.
2. For each search, Shelf requests page 1, 2, 3… with `amazon_search`. A few searches run at once; the pages of one search run in order.
3. A search stops when a page comes back empty or visibly short, when Amazon reports no next page, or at the page count.
4. Every page is saved raw as `.data/sweeps/<project>/<sweep id>/<search>-p<page>.json`. A manifest (`sweep.json`) is rewritten after every request, so the browser can follow a sweep live and a stopped sweep can resume.
5. Products are deduplicated by ASIN across searches. Sponsored listings are kept, flagged, and left out of the organic statistics.

What the app reads off the set, with every product counted once: the sales floor by group; where the sales sit by the page a product was first seen on; per search, the number of products, how many carry a sales number, the floor, the biggest seller and its share, whether the first listing is the biggest seller or the cheapest, the median price, the sponsored share and the page-one share. Sweep the same project again on another date and the two are compared product by product (below).

## Run locally

You need Git and **Node.js 22 or newer**. No npm packages, no database, no build step.

```sh
git clone https://github.com/SearchApi/shelf.git
cd shelf
cp .env.example .env         # paste your SearchApi key
npm run sweep -- --dry-run   # prints the plan and the request ceiling, sends nothing
npm run sweep -- --project=us-300
npm start
```

Open **http://127.0.0.1:5210**. Another port: `PORT=5310 npm start`.

Create a [SearchApi account](https://www.searchapi.io/users/sign_up) and put the key in `.env` as `SEARCHAPI_API_KEY=...`. The key is read by the server and the collector on this machine and never written to a capture. If you prefer, click **Connect key** in the browser; that key lives only in the server's memory.

## Projects

`projects.json` holds the projects. Two ship with the repo: `us-300` (300 searches in 15 groups on amazon.com) and `br-60` (the same groups, 4 searches each, in Portuguese on amazon.com.br).

```json
{
  "id": "us-300",
  "name": "300 searches on amazon.com",
  "amazonDomain": "amazon.com",
  "pages": 3,
  "keywords": [
    { "q": "wireless mouse", "group": "Computer accessories" },
    { "q": "air fryer", "group": "Kitchen" }
  ]
}
```

**Add project** in the browser writes the same file from a text box: one search per line, a line ending with a colon starts a group. It tells you how many requests the sweep will take at most.

## Sweeping

```sh
npm run sweep -- --project=us-300
npm run sweep -- --project=us-300 --dry-run
npm run sweep -- --project=us-300 --max-keywords=5          # a taste: the first five searches only
npm run sweep -- --project=us-300 --resume=<sweep id>       # continue a stopped or failed sweep
npm run sweep -- --project=us-300 --concurrency=4           # searches in flight at once (default 3)
```

Each request is 1 credit. The CLI prints one line per request: search, page, rows, sponsored rows, rows with a sales number, new products, running total, and why a search stopped. A request that fails with a transient error is retried twice with a pause; a search that keeps failing is skipped and retried when you resume the sweep. A key, credit or permission error stops the sweep at once, so a bad key never burns the rest of the list. The **Start sweep** button in the browser does the same thing, asks before spending, and shows the sweep filling in.

For the 300 searches at 3 pages: at most 900 requests. Searches with a short last page stop earlier; the app shows the real number.

## Reading the results

The project page shows the unique products, the sales floor added up, the share of products with a sales number, the requests so far, the sponsored share, and how many searches have their biggest seller in the first position. Below: the group chart, the page-depth bars, the searches table (click a search to filter the products), and the product table with filters (group, search, organic only, sponsored, Overall Pick, limited-time deals, struck-through price, no sales number, min bought per month, min rating, min reviews, max price, text). Every row links to the listing on Amazon and to the raw API response it came from. **Download CSV** exports the filtered rows.

`npm run report` prints a Markdown summary of the latest sweep: totals, groups, the most concentrated searches and the top products by the sales number. It reads from disk and costs nothing.

## Comparing two sweeps (the Black Friday question)

Sweep the same project on two dates and Shelf puts them side by side, product by product, matched by ASIN. Every product that had a price on both dates gets a verdict: cheaper, dearer or the same (within 1%). The struck-through "list" price on the later date is read against the price the product actually had on the earlier date, so you can see how much of a discount is a discount:

- the share of products that cost less than on the earlier date, and the median change;
- how many struck-through "deals" are not a lower price than before, and the advertised discount against the real one (medians);
- how many struck-through prices were raised, or appeared where there was none;
- the deal badge, coupon and sponsored shares on each date;
- in how many searches the first listing or the biggest seller changed.

In the browser, a project with two or more sweeps shows **Compare sweeps** (or open `/#compare`). Pick the two dates, filter the products (cheaper, struck-through but not cheaper, struck-through price raised, new deal badge...), click **before** or **after** on a row to see the raw capture it came from, **Download CSV** for the filtered rows. From the terminal:

```sh
npm run compare -- --project=us-300                              # oldest finished sweep against the newest
npm run compare -- --project=us-300 --before=<sweep id> --after=<sweep id> --top=20
```

Two dates, two prices. A product that is cheaper here was cheaper on the later date than on the earlier one, for this delivery location, in Amazon's default order; nothing is known about the days in between. The sales number is a floor for the past month, not for the sale day.

## With Claude

Point Claude Code (or any agent) at the folder and ask, for example:

> Read `.data/sweeps/us-300` (or run `npm run report -- --project=us-300`). In which groups is the cheapest product also the biggest seller, and which searches have one product holding more than half of the floor? Short table with the Amazon links, and say the sweep date and the request count.

Or, with two sweeps on disk:

> Run `npm run compare -- --project=us-300`. Which groups got cheaper for real, and in which groups is the struck-through price doing most of the work? Give me five products whose advertised discount is biggest while the price is the same as a month ago, with links.

The captures are plain JSON with dates, so the answer is checkable. Pair it with the [SearchApi skill for Claude](https://github.com/SamJale/SearchApi-Claude-Plugin) when you want the agent to run new sweeps.

## Reading the numbers honestly

- "10K+ bought in past month" is a floor that Amazon rounds down. Say "at least", never "sells 10,000". A listing without the number is "not shown", never "sells nothing".
- Adding floors across products gives a floor of floors. Use it to rank groups and searches, not as a market size.
- A sweep is a snapshot of what Amazon returned on a date, for a delivery location, in the default sort. Page size is Amazon's choice; "page one" means page one as served.
- A sponsored listing is a fact about the page that day, not a verdict on the product. Overall Pick, Amazon's Choice, Best Seller and the struck-through price are Amazon's labels.
- Comparing two sweeps compares two days. "Cheaper than a month ago" is true of those two dates and says nothing about the days in between, or about the lowest price the product ever had.
- Shelf reads no reviews, no seller names and no personal data, and gives no advice on what to sell.

## Project layout

```
projects.json        projects: marketplace, searches, pages
scripts/start.mjs    local server (static files + JSON API), 127.0.0.1:5210
scripts/sweep.mjs    sweep CLI, one request per search and page
scripts/report.mjs   Markdown summary from disk
scripts/compare.mjs  two sweeps side by side, Markdown
server/searchapi.mjs SearchApi client and usage counter
server/shelf.mjs     pure data shaping: sales floor parsing, dedupe by ASIN, stats, sweep comparison
server/store.mjs     projects.json and the sweeps on disk
server/sweeper.mjs   the sweep (shared by the CLI and the browser)
server/routes.mjs    JSON API
public/              the browser app (no framework)
tests/               node --test
```

`npm run check` runs the syntax checks and the tests.

## License

MIT. Built by Gabs Ferreira for SearchApi as the companion to a video on the SearchApi YouTube channel.

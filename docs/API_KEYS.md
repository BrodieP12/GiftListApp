# Outside services' API keys

The Edge Functions read each key from Supabase Vault (Integrations › Vault),
under the exact lower-case name below, through `service_secret()`
(migration 033). An Edge Function secret with the same name in upper case
(e.g. `LINKUP_API_KEY`) wins if set. A missing key just means that service
is skipped; nothing fails. Keys added to Vault are picked up without a
redeploy (found keys are cached for the life of a function instance, so a
changed key can take a few minutes to be used).

| Vault name | Service | Used for | Free plan (check when signing up) |
|---|---|---|---|
| `groq_api_key` | Groq | Backup when Gemini fails (add from link, Find Online photo step, Refine, order emails) | Free tier, no card |
| `linkup_api_key` | Linkup | Web search, tried 1st | Monthly credit, no card |
| `exa_api_key` | Exa | Web search, 2nd | $10 credit a month, no card |
| `tavily_api_key` | Tavily | Web search, 3rd (or the existing `TAVILY_API_KEY` secret) | 1,000 credits a month |
| `brightdata_api_key` + `brightdata_serp_zone` | Bright Data | Web search, 4th. The zone is the name of a SERP API zone (default `serp_api1`) | 5,000 requests a month |
| `serper_api_key` | Serper | Web search, 5th | 2,500 once |
| `serpapi_api_key` | SerpApi | Web search, 6th | 250 a month |
| `scraperapi_api_key` | ScraperAPI | Web search, 7th | Trial credits |
| `jina_api_key` | Jina | Web search, 8th | Free tokens once |
| `bestbuy_api_key` | Best Buy Products API | Exact Best Buy prices in See where it's sold, price tracking of Best Buy links, filling in items from Best Buy links | Free key |

Search order and fallback: `supabase/functions/_shared/webSearch.ts`. A
service answering 401/402/403/429 is skipped for an hour.

To see which names are stored (never the values), run in the SQL editor:

```sql
select name, created_at from vault.secrets order by name;
```

To check a service is working, look at the function's logs (Edge Functions ›
find-product-listing / item-offers / extract-product › Logs) for lines such
as `find-product-listing: linkup answered 401, trying the next service`.

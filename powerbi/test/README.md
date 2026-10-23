# Visual test harness

Runs the visual in a plain browser with a mock Power BI host. It covers data paging,
track building, gate drawing, saved state, report filters and the download service.

```sh
npm run sync                                   # copy ../ui into src/gen
python3 test/make_rows.py                      # needs the validation export (see samples/README.md)
npx esbuild src/visual.ts --bundle --format=iife --global-name=TBV \
  --outfile=test/visual.bundle.js --loader:.less=empty \
  --alias:powerbi-visuals-api=./test/pbi-stub.js
python3 -m http.server 8765                    # then open http://127.0.0.1:8765/test/harness.html
python3 test/run_harness.py                    # optional: scripted check with Playwright
```

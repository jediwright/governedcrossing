# Index trial

Files from a one-day trial, on 18 December 2026, of a public index for crossing records. The question was whether someone holding a published entry could look up its crossing record and check it. Both records under "Live examples" in the [repository README](../README.md#live-examples) were found, returned unaltered and verified.

The index was temporary and is not linked here. It ran [HappyView](https://github.com/gamesgamesgamesgamesgames/happyview) 3.0.0-beta.47 on [HappyProto](https://happyproto.at/). HappyView was in beta, so details may have changed since.

## Files

| File | Purpose |
|---|---|
| `queries/getCrossingRecord.json`, `.lua` | Fetch one record by its AT-URI. |
| `queries/listCrossingRecords.json`, `.lua` | List records, or filter them by the entry that crossed (`target`), the record they follow (`upstream`), `recordId` or `emittedBy`. |
| `check-index.mjs` | Compares what an index returns with the account's own copies, and verifies the signatures. Read-only. |

The two query definitions are drafts. They are not published as lexicons and may change.

## Repeat it

You need a HappyView instance with its Lua and Records plugins installed, and Node 22 or later.

1. Add `org.governedcrossing.temp.crossingRecord` as a network lexicon, with backfill on. Wait for the backfill to finish.
2. Add each query's `.json` file as a lexicon on the instance, and attach its `.lua` file as the script. The triggers are `xrpc.query:org.governedcrossing.temp.getCrossingRecord` and `xrpc.query:org.governedcrossing.temp.listCrossingRecords`.
3. Run `npm ci` in [`tools/`](../tools/). The checker uses that folder's signing code and packages.
4. From this folder, run:

```
node check-index.mjs https://<your index>
```

It makes ten checks against the two live example records and ends in `RESULT: PASS (10 of 10)` if they all pass. If your instance refuses anonymous calls, set `HV_CLIENT_KEY` and `HV_CLIENT_SECRET` in the environment first.

The copy of the checker here has tidied comments, labels and a new default folder for `tools/`. The checks are the ones that ran in the trial.

## Limits

- **Indexed does not mean verified.** Anyone can publish into this collection. Check signatures yourself.
- **No result does not mean nothing crossed.** It means only that this index holds no matching record.
- **This is not an independent check.** The queries, the checker and the signing code are this project's own.
- **Not tested:** picking up a new record as it is published, updates and deletions.

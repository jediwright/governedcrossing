# Tools

Scripts that produce, check and publish governed crossing records for the draft `org.governedcrossing.temp.*` lexicons. They made the examples listed under "Live examples" in the repository README.

These are working scripts for one emitter, not a general library. The emitter's DID and key reference are fixed in `lib.mjs`.

## What they do

A crossing record pair describes one act: data leaving an access-controlled document for the public network. The steps are separate so that the records can be checked before they are published.

| Step | Command | Network | What it does |
|---|---|---|---|
| 1 | `npm run cross` | yes | Runs one public crossing and stores the records the crossing code wrote: an intent before publication, a completion after it succeeded. |
| 2 | `npm run sign -- --store <folder>` | no | Maps those records onto the lexicon, adds a record id and a fresh salt to each, links the completion to the intent, and signs both. |
| 3 | `npm run check -- --store <folder>` | no | Validates both records against the lexicons in this repository and against `CONFORMANCE.md` sections 1 to 5, 7 and 9. |
| 4 | `npm run publish-records -- --store <folder> --yes` | yes | Publishes the two records, then reads each back and compares it with the local copy. |

Step 1 publishes a `com.whtwnd.blog.entry`. That write is permanent. Step 4 refuses to run unless step 3 passes on the files as they are.

To check a published record from the network, with no sign-in:

```
npm run verify -- at://did:plc:4xoefmmbsulm4xns3kbb6mnk/org.governedcrossing.temp.crossingRecord/<record key>
```

It reports three results:

| Result | What it covers |
|---|---|
| Signature | Each inline signature, against the key in the signer's DID document. If that document can't be read, the signature is not checked and the result is INCOMPLETE. Other entries in `signatures` are noted, not checked. |
| Rules | The lexicon and the `CONFORMANCE.md` rules that can be checked from outside. For a completion, also its intent, the link between them, and whether the content that landed gives the digest the intent authorized. An intent that is not published is noted, and is not a failure. A target in someone else's repository fails unless its owner countersigned the completion. |
| Target | For a completion, whether the record at `crossingTargetURI` still has the CID the completion names. If not, it was changed after the crossing or never matched. The verifier can't tell which, so it reports CHANGED. |

The overall result is PASS, FAIL or INCOMPLETE, as `CONFORMANCE.md` section 10 defines them, with exit codes 0, 1 and 3. A pass does not show that the emitter's statements are true.

To check an intent that its emitter gave you privately, add `--intent <file>` to the same command, with the completion's address. It checks the intent's signature, that the completion links to it, and that the content that landed is what it authorized. The file is read locally and is not sent anywhere.

## Test vectors

`npm test` runs the verifier over the records in `vectors/`, with no network. Each vector states the expected results. They are signed with a throwaway key, except the live examples. `npm run vectors` rebuilds them. `rules.test.mjs` then breaks one rule at a time and expects that rule's own line to fail.

Step 1 has two test modes. `--dry-run` signs in and runs the whole path, but the publish is rejected, so nothing is written. `--rehearse` uses no network at all; step 2 then takes `--throwaway-key`, and step 4 refuses the folder.

For a source that is not public, add `--private-source` to step 1. The entry then carries no `seamCrossingRef`, steps 1 and 3 search the entry and the completion for source details, and step 4 publishes only the completion. The signed intent stays in the store. Keep it: it is the only way to show the source later, and it can be checked against the completion. If it names someone else's space or content, show it only with their agreement. If even the existence of the source must stay private, skip step 4. For any other crossing, `--completion-only` in step 4 also keeps the intent in the store.

## Your own text

By default step 1 publishes a fixed worked example. To publish your own:

```
npm run cross -- --private-source --entry post.md --notes notes.md
```

- `--entry` is a Markdown file. The first line is `# Title` and the rest is the content.
- `--notes` is optional. The notes go into the private source document beside the text and are never published. Step 1 refuses an entry that repeats a line of them.
- A live run shows the text and stops. Add `--yes` to publish it.

Read the text for private details first. The tools look only for addresses, identifiers and repeated notes. The entry's `createdAt` is the time of the run.

Step 1 imports the text into a new access-controlled document, then saves that document and the assembly document in the store's `source` folder before anything is published. These copies are not encrypted. They hold the text and the notes, but not the access grants or any earlier drafts. If you show someone the signed intent, the copies let you show the document behind it too.

## Two devices

`npm run two-device` rehearses a crossing whose source is written on another device, usually a phone on the same Wi-Fi. It prints an address and a code for the phone's browser. Then:

1. The phone makes its own key, writes a note into an access-controlled document, and gives this computer read access.
2. This computer reads the note, rehearses the crossing, signs it with a throwaway key and runs step 3.
3. The phone removes the access. This computer tries the same note again and should refuse.

It passes if the first attempt completes, the second is refused with no record written, and an edit made before the removal arrives but one made after it doesn't. The result is in `two-device-result.json` in the store folder. It never signs in, and it has no code that publishes.

What to know before relying on it:

- The page is served over plain http, so someone on the same network could read the code or change the page. Use a network you trust and a made-up note.
- This computer sends the phone the page's code. The two devices are separate, but the phone is not running independent software.
- This computer keeps the copy it read before the removal. The refusal is this tool checking its access, not the note becoming unreadable.
- One person holding both devices does not show that one person gave permission to another.

## Setup

- Node 22 or later. Run `npm ci` in this folder.
- `package.json` sets `zod` to 4.6.7, because the version `@atproto/lexicon` asks for has a known memory-exhaustion issue ([GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5)). Remove the override once `@atproto/lexicon` moves to a fixed version.
- A clone of [`jediwright/employment-seam`](https://github.com/jediwright/employment-seam) at commit `fb05ea1`, with `npm ci` run in its `substrate-crossing` folder and a `.env` there holding the account handle and an App Password. Point `EMPLOYMENT_SEAM_DIR` at the clone. Step 1 uses that code in place and refuses to run if the clone is at another commit or has uncommitted or untracked files.
- A store folder outside any git repository. The default is `~/governedcrossing-store`; set `GC_STORE_DIR` to change it. The signed records in the store are the canonical copies. What is published is a copy.

## The signing key

Step 2 asks for the secret key at a terminal prompt. The input is hidden. The key is not read from a file, an argument or the environment, and it is not written anywhere. The step refuses to sign if the key does not match the public key of the `#governedcrossing` verification method.

## How records are signed

Signatures follow the ATProtocol Attestation Specification v1.0 and `CONFORMANCE.md` section 3. The signed CID is computed over the record in the AT Protocol data-model form, in which a `bytes` field such as `salt` is a CBOR byte string.

`atproto-attestation-verify` 0.14.5 computes the CID from the JSON form instead, in which the same field is a map holding base64 text. It therefore rejects these signatures, and would reject any signature made this way on a record with a `bytes` field outside `signatures`. Version 0.15.0 uses the data-model form and accepts them, so use that version for an independent check of the signatures. Step 3 and `verify.mjs` verify the signatures with this repository's own code, which is not an independent check.

## Files

| File | Purpose |
|---|---|
| `1-cross.mjs` to `4-publish.mjs` | The four steps. |
| `lib.mjs` | Encoding, CIDs, signing and verification, the store, the clone check. |
| `projection.mjs` | The field mapping onto the lexicon. |
| `checks.mjs` | The offline check used by steps 3 and 4. |
| `entry.mjs` | Reads the entry text and the private notes. |
| `leak.mjs` | Searches records for details of a private source or for the entry's own text, and the entry for repeated notes. |
| `rules.mjs` | The rules shared by the offline check and the verifier. |
| `verify.mjs`, `verify-core.mjs` | Read-only check of a published record. |
| `vectors.mjs`, `vectors/`, `vectors.test.mjs` | Test vectors and the test that runs them. |
| `rules.test.mjs` | One broken record for each rule. |
| `proto-resolve.mjs`, `proto-hooks.mjs` | Let step 1 load the crossing code's dependencies from the `employment-seam` clone. |
| `two-device/` | The two-device rehearsal: `start.mjs` starts it, `mac.mjs` is this computer's side, `phone.mjs` and `index.html` are the phone's page, and `party.mjs`, `link.mjs` and `plain-crypto.mjs` are shared parts. |

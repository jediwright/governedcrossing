# Governed Crossing

A governed crossing record is evidence that data crossed from a person's own system into shared infrastructure: what was authorized to cross, by whom, when, under what exposure claim, and where it landed. This repository holds the ways that record is written down (bindings), the rules a record must meet beyond its schema (conformance), and a verifier with test vectors.

<a href="https://governedcrossing.org/motion-plate/" target="_blank" rel="noopener"><img src="motion-plate/preview.jpg" alt="The Governed Crossing — motion plate"></a>

*One crossing, start to finish. Click through for the animated version.*

The record's meaning is defined by the [`seam:CrossingRecord` vocabulary](https://github.com/jediwright/seam-stack/blob/main/vocab/crossing-record/0.1/schema.md) in [Seam Stack](https://github.com/jediwright/seam-stack). This repository does not redefine it; each binding maps onto it.

## Status

Draft. The first binding is a set of AT Protocol lexicons in the `org.governedcrossing.temp.*` namespace. Anything under `temp` may change without notice. Stable `org.governedcrossing.*` names will be published separately and will not be implied by use of the drafts.

In draft: [`drafts/access-change.md`](drafts/access-change.md), a design for recording access changes. Its feedback window closed on 26 October 2026, and feedback is still welcome. Files in `drafts/` are not part of the specification.

## Live examples

Two crossings, both published from a project test account: one with a source made to be shown, and one with a private source.

### What the checker's answers mean

The verifier in [`tools/`](tools/) gives one of three answers. [`CONFORMANCE.md`](CONFORMANCE.md) section 10 defines them in full.

- **PASS**: every check the rules call for was made, and none failed.
- **INCOMPLETE**: nothing failed, but a check the rules call for could not be made. For example, the entry was edited or deleted after it crossed.
- **FAIL**: a signature does not verify, or a rule is broken.

A PASS does not show that the emitter's statements are true.

### A public intent and completion

One public crossing, recorded as an intent and a completion. Published 2 October 2026 (UTC).

| | AT-URI |
|---|---|
| The entry that crossed | `at://did:plc:4xoefmmbsulm4xns3kbb6mnk/com.whtwnd.blog.entry/3mwucfb56cu2n` |
| Intent | `at://did:plc:4xoefmmbsulm4xns3kbb6mnk/org.governedcrossing.temp.crossingRecord/3mwuctw3bov2g` |
| Completion | `at://did:plc:4xoefmmbsulm4xns3kbb6mnk/org.governedcrossing.temp.crossingRecord/3mwuctwkdx62t` |

The crossing code wrote an intent before the entry was published, and a completion after the publish succeeded. Both were then put into this record format and signed, about eight minutes after the crossing; the completion links back to the intent. The timestamps inside the records are the emitter's own declaration of when each was first written. The published records are copies; the signed originals stay on the emitter's own system.

The public records can't show that the intent came before the entry. That order is the emitter's statement. The entry carries a hash of the original intent, so only someone given that original could check it.

**Check them yourself**

1. Open either record in any PDS browser, or fetch it with `com.atproto.repo.getRecord`.
2. In the completion, `chainReference.recordId` is the intent's `recordId`, and `chainReference.cid` is the intent's link CID ([`CONFORMANCE.md`](CONFORMANCE.md) section 7).
3. Run `npm ci` in [`tools/`](tools/), then `npm run verify -- <AT-URI>`. It checks the signatures against the key in the DID document, the conformance rules, the link, and that the entry is still the one the completion names and holds the content the intent authorized.

**What has and has not been verified**

The signatures follow the ATProtocol Attestation Specification v1.0 and `CONFORMANCE.md` section 3. They verify with the code in `tools/`, which is this project's own code, and with one independent tool: `atproto-attestation-verify` built from the [atproto-crates](https://tangled.org/ngerakines.me/atproto-crates) repository at commit `e63a87bb` (version 0.15.0-rc.5) reports both records as verified. Version 0.14.5, the latest on crates.io on 2 October 2026, rejects them. The two versions differ on how a `bytes` field outside `signatures` enters the signed CID: these records use a CBOR byte string, as in the AT Protocol data model; 0.14.5 uses the JSON `{"$bytes": …}` map. Every record here carries a `bytes` salt, so the two give different CIDs. From 0.15.0-rc.5 the tool uses the data-model form, and its README says so. Version 0.15.0 is now on crates.io and verifies both records, so there is no need to build from source. The tool's README cites a separate specification text, [badge.blue](https://badge.blue). These records differ from it on two points: the signature is base64 without padding, where badge.blue writes padding, and the signature entry has no `cid` field, where badge.blue adds one. Neither stops the records verifying: badge.blue tells decoders to accept unpadded input, and the verifier recomputes the CID and does not read a stored one. Whether these lexicons should adopt both is open for their next revision.

The host accepted both records without validating them and reported the validation status as `unknown`, which is what the reference server does for a lexicon it does not have built in. The records were validated against the lexicons in this repository before they were published.

**Finding the record from the entry**

The entry doesn't point to its crossing record. It does carry a `seamCrossingRef`, which holds the source document's address and a hash of the crossing code's original intent, before it was put into this format. That intent isn't published, so the hash can't be looked up. The tools leave this field out when a source is private. The completion names the entry, so an index of crossing records can look it up in that direction. I tested this on 18 December 2026 with a temporary index running HappyView on [HappyProto](https://happyproto.at/), a hosting service I don't run. Starting from the entry, it found the completion, and the intent led to the same completion. Both records came back with unchanged CIDs and signatures that still verified, with no account needed.

Two things to know if you build an index of these records:

- **Return each record exactly as stored.** HappyView's built-in single-record lookup adds a `uri` field inside the record, which changes its CID and breaks signature checks. My queries returned the stored record inside a wrapper instead.
- **Indexed does not mean verified.** I found no schema or signature check in HappyView's ingest code, so anyone could publish a record into this collection and have it listed. Check signatures yourself.

I set up the index and wrote the queries and checks, so this is not independent adoption. Both records were already published when the index started, so picking up a new record as it appears is untested, as are updates and deletions. The queries and the checker are in [`index-trial/`](index-trial/).

**Notes**

- Made against the lexicons at commit `cef92b4`. The `temp` lexicons are drafts. When they change, a new pair will be added and this one marked superseded; it will not be deleted.
- The entry's title carries the emitter's local date, 1 October. Record timestamps are UTC.
- The crossing ran on prototype code from [`jediwright/employment-seam`](https://github.com/jediwright/employment-seam) at commit `fb05ea1`. The `keyhive:` and `automerge:` values in the intent name the software that held the source document. That document was held in memory only and was not kept, so those addresses no longer lead to anything.
- The account is hosted, so the intent declares `identityCustodyClass: provider-custodied`.

### A completion published alone

One public crossing from a private source. Published 30 December 2026, US Eastern time. The timestamps in the records are UTC, so they read 31 December. The entry describes itself: *Publishing from a private document without saying which one*.

| | AT-URI |
|---|---|
| The entry that crossed | `at://did:plc:4xoefmmbsulm4xns3kbb6mnk/com.whtwnd.blog.entry/3n5wshsepvw2i` |
| Completion | `at://did:plc:4xoefmmbsulm4xns3kbb6mnk/org.governedcrossing.temp.crossingRecord/3n5wsjni5ty23` |
| Intent | Not published. It names the source, so it stays with the emitter. |

To check it, run `npm run verify -- <completion AT-URI>` in [`tools/`](tools/). It checks the signature, the rules and that the entry is still the one the completion names, and notes that the intent is not published. Someone the emitter has given the intent to can add `--intent <file>`, which also checks that the completion links to that intent and that the entry holds the content it authorized.

What this example does not show:

- The public record does not prove that the source was private, or who approved the crossing. It shows that an unpublished intent exists.
- Neither the public record nor the private intent can show that the intent was written before the entry was published. The entry says it was, but that is the emitter's statement. To protect the source, the entry carries no hash of the intent, so even someone given the intent can't confirm the order.
- The text was finished first. The tools copied it, with private notes, into a new access-controlled document when they ran.
- Permission was granted and checked between two identities controlled by the same person, on one machine.
- The rules and the target were checked only with this project's own tools. The signature also verifies with an independent tool, `atproto-attestation-verify` 0.15.0, which I ran on 31 December 2026.

## Principles

- **The record lives with the person.** The canonical copy of a crossing record stays on the emitting party's own system. AT Protocol carries copies of it, never its home.
- **A public copy discloses no more than the crossing did.** When a crossing is itself public, the full record may be published. When it is private, at most a small commitment is published (a fingerprint of the record, who issued it, and when); the full record travels privately to the other party.
- **A private source can stay private.** When something from a private place is published, the completion can be published without the intent that names the source. The intent stays with the emitter.
- **Crossings that did not go through leave no public trace.** Nothing is published about a blocked crossing, or about one whose act the emitter has not seen succeed. The record stays with the party.
- **You can't claim someone else's post.** A public crossing counts only if the record that crossed is in the emitter's own repository, or that repository's owner has signed the completion too.
- **Records are signed and non-repudiable.** Every record carries its emitter's signature, following the [ATProtocol Attestation Specification v1.0](https://tangled.org/strings/ngerakines.me/3m3fy2xuahc22). This is a deliberate difference from permissioned spaces, which are designed to be deniable.
- **Records describe what crossed; they never contain it.** A record carries digests and references only.
- **Exposure claims are upper bounds.** Once data crosses into a globally indexed system, nobody can promise it will not be copied. Records say so (`exposure-unbounded`) instead of claiming more control than exists.

## Layout

```
lexicons/org/governedcrossing/temp/
  crossingRecord.json   one record type for all crossing records; recordType tells them apart
  commitment.json       the public commitment to a privately held record
  defs.json             signature type, record references, crossing extensions
CONFORMANCE.md          rules a record must meet that a lexicon cannot express
tools/                  scripts that produce, check, publish and verify records, with test vectors
index-trial/            queries and checker from the December 2026 index trial
```

## Relation to the vocabulary

The lexicons list every value currently registered for the vocabulary's controlled fields. The published vocabulary page lists an earlier subset and is being updated. Until it lists them all, use the values in the lexicons.

## License

MIT. See [LICENSE](https://github.com/jediwright/governedcrossing/blob/main/LICENSE).

---

MIT License · Built with AI-collaborative methods · Intellectual direction and authorial responsibility: Jedi Wright · [Systems of Thought](https://www.systemsofthought.com/) · UX Minds, LLC

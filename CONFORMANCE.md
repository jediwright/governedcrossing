# Conformance

AT Protocol lexicons check shape. These rules cover what a shape cannot express. A record that passes lexicon validation but breaks one of these rules is valid AT Protocol and is **not** a conformant governed crossing record.

Status: draft, applying to the `org.governedcrossing.temp.*` lexicons.

## 1. Values

Controlled fields (`recordType`, `governanceEvent`, `boundType`, `provenanceStatus`, `lineageAnchorType`) are open lists in the lexicons. A conformant record uses only values registered for the `seam:CrossingRecord` vocabulary. Until the published vocabulary page lists every registered value, use the `knownValues` in these lexicons, which do. `lineageAnchorType` values `witness-signed` and `timestamp-signed` are defined but not yet usable; `author-declared` is the current value.

`boundType` must match what the architecture can actually enforce. Claiming more control than exists is not permitted; claiming less is also an error. On a public crossing, `boundType` and `declaredBoundType` are `exposure-unbounded`, because nobody can limit who copies a public record.

## 2. Required-when rules

- `crossingIntent` is present if and only if `recordType` is `crossing-intent`; `crossingCompletion` if and only if it is `crossing-completion`.
- A `crossing-completion` carries `chainReference` naming its `crossing-intent`. Both have the same `emittedBy`.
- `provenanceStatusBasis` is present when `provenanceStatus` is not `asserted`.
- `supersededBy` is present when `provenanceStatus` is `superseded`.
- `chainDepth` and `lineageAnchorType` are present when `chainReference` is present. `chainDepth` is one more than that of the record `chainReference` names, which counts as 0 when it has none.
- `governanceEvent` is `substrate-crossing` on a `crossing-intent` and a `crossing-completion`.
- `regimeAcknowledgment`, `grantReference` and `sourceDocumentCID` are not empty.

## 3. Signatures

- Every conformant record carries its emitter's inline signature (`org.governedcrossing.temp.defs#signature`, `role: emitter`), made with a `key` that belongs to the `emittedBy` DID. The lexicon leaves `signatures` optional only because the Attestation Specification requires records to validate with or without signatures.
- Signatures follow the [ATProtocol Attestation Specification v1.0](https://tangled.org/strings/ngerakines.me/3m3fy2xuahc22): sign the CIDv1 (DAG-CBOR, sha2-256) of the record with `signatures` removed and a `$sig` object inserted. `$sig` is the signature object without its `signature` field, plus `repository`.
- This profile fixes `$sig.repository` to the record's `emittedBy` DID for every signature and proof, wherever the copy is housed. The specification uses the DID of the repository housing the record; the two are the same only for signatures on a public copy held in the emitter's own repository. Commitments, and signatures on the emitter's own copy or on a delivered copy, verify only when the verifier is given `emittedBy` as the repository DID. A standard verifier that takes the repository from where a copy is housed will reject them.
- This binds every signature to the emitter, not to a location. A copy housed anywhere verifies as emitted by `emittedBy`, and no copy can be passed off as another party's record. The profile does not prevent copying: a counterparty that publishes a privately delivered record publishes a verifiable record, because crossing records are deliberately non-repudiable. Others should reference records, not copy them.
- Other parties may countersign with a `role` (`counterparty`, `institution`). Every signer signs the same record content under its own `$sig`. For inline countersignatures, `key` and `role` enter the signed CID, so each inline signer's CID is different. Remote countersignatures whose proof records have the same type and fields share a CID and are told apart by their reference URI.
- On private crossings, countersignatures are inline only. A remote proof in a countersigner's public repository would reveal that the crossing happened. Remote (`com.atproto.repo.strongRef`) countersignatures are for public crossings only.
- No lexicon here yet defines a remote countersignature proof record. Until one does, a remote countersignature on a public crossing is a specification-conformant proof of another type, and its `role` is outside this vocabulary.
- Countersignatures do not make a record witness-signed.
- Emitters are advised to sign with a dedicated verification method, so that rotating other keys does not orphan signatures.

## 4. Salt

Every conformant record carries `salt`: at least 16 bytes, generated fresh at random for each record at emission and never reused. The salt keeps a predictable record, or a reference to one, from being confirmed by guessing. Reuse cannot be detected by third parties; a reused salt lets any counterparty that received one record confirm guesses about the emitter's other records.

## 5. Completion, and what is never published

- A `crossing-completion` must be emitted whenever the emitter observes that the crossing act succeeded, including after `crossingTimeoutHorizon` or after recovering from a failure.
- A substrate crossing did not complete if its act had not been observed to succeed by its `crossingTimeoutHorizon`. A later completion changes that: the crossing is then complete.
- No record of a substrate crossing that did not complete is published in any form: no commitment and no projection, on private or public crossings.
- No record of a blocked gate check is published in any form, whatever its record type. It stays on the emitter's own system and may be delivered privately to the counterparty.

**What landed.** `authorizedContentDigest` covers the content that was authorized, not the whole target record. For a `com.whtwnd.blog.entry` it is the SHA-256 digest, as 64 lowercase hex characters, of the UTF-8 text of the JSON array `[title, content, createdAt]` as ECMAScript's `JSON.stringify` writes it: no whitespace, and `null` in place of a missing `title` or `createdAt`. Other fields of the entry are outside the digest. `crossingTargetCID` covers the whole record as it landed. No digest rule is defined here yet for other target lexicons.

If the content that landed does not give the authorized digest, it is not what was authorized. The `crossing-completion` is still emitted and records what landed, but it is not a valid completion and leaves the chain open. An emitter that delivers or publishes it says so.

The target named by a completion is in the repository of the intent's `targetDID` and in the collection named by `targetLexicon`.

**Dates.** All dates are author-declared, and a record whose dates contradict each other is not conformant:

- Neither the completion's `emittedAt` nor its `completedAt` is earlier than the intent's `emittedAt`.
- `gateCheckedAt` is not later than the intent's `emittedAt`.
- `completedAt` is not later than the completion's `emittedAt`, and not earlier than `crossingGrantHorizon` when the intent has one.
- `emittedAt` is not later than the time of the check. A checker may allow a few minutes for clocks that differ.

**Whose target it is.** The target of a public crossing is in the emitter's own repository, or the `crossing-completion` carries an inline countersignature from the owner of the repository it is in: `role: counterparty`, with a `key` that belongs to that repository's DID. Without one, the completion is not conformant, because anyone could name a stranger's record as their own crossing. A remote countersignature does not meet this rule yet (§3).

**Public and private crossings.** A substrate crossing is public when anyone can read the target, and private otherwise. The source does not decide this: a public crossing may have a private source.

**Completions published alone.** An emitter may publish a `crossing-completion` without its `crossing-intent`, and need not say why. The completion is conformant. Its `chainReference` still holds the intent's `recordId` and link CID.

**Private sources.** When the source of a public crossing is not itself public:

- No published record, including the record that crossed, carries the source's address, content address, lineage or grant reference, or anything else that identifies it.
- The `crossing-intent` names the source, so it is not published. It stays on the emitter's own system. The emitter may show it privately to anyone it chooses, who can check it against the completion's `chainReference`. When it names a space or content that belongs to someone else, the emitter shows it only with the owner's agreement. The link CID covers the intent's `salt`, so a guess at the source can't be confirmed from the completion.
- A link from the record that crossed to an unpublished earlier version is removed before the intent is emitted.
- When the existence of the source must itself stay private, the emitter publishes no crossing record.

## 6. Commitments

- For a completed private substrate crossing, the emitter may publish a commitment (`org.governedcrossing.temp.commitment`) to the `crossing-completion` in its own repository, after the completion is emitted. Commitments are optional and make no claim that every crossing is committed. No commitment is made to a `crossing-intent`, and none yet for other record types.
- A commitment is a remote proof under the Attestation Specification with this profile's repository rule (§3): its `cid` is computed over the committed record with `signatures` removed and `$sig` set to the commitment record without `cid`, plus `repository` = the committed record's `emittedBy`. It is a different CID from the emitter's inline-signature CID.
- `commitment.emittedBy` equals the DID of the repository housing the commitment.

## 7. References between records

`chainReference` names the upstream record by `recordId` (the canonical record's own identifier, not an AT-URI of a copy) and by its link CID: the CIDv1 (DAG-CBOR, sha2-256) of the record with `signatures`, every `$type` key at any depth, `provenanceStatus`, `provenanceStatusBasis` and `supersededBy` removed, and no `$sig` inserted. The link CID is a content address, not a signature or proof, and is never verified as one. Re-signing, key rotation, additional signatures, namespace changes and status changes leave it unchanged.

## 8. Access changes

A change in who can see data, where the data itself does not move, is not yet covered by these lexicons. A design for recording it is in progress. Until it is published, an access change is not recorded with `crossing-intent` and `crossing-completion` records, which describe data that moves.

## 9. Content

A record never contains the content that crossed; only digests and references.

## 10. What a checker reports

A checker reports one overall result, and says which checks led to it:

- **FAIL**: a signature does not verify, or a rule here is broken.
- **INCOMPLETE**: nothing failed, but a check these rules call for could not be made.
- **PASS**: every check these rules call for was made, and none failed.

A result covers what the records show. A PASS does not show that the emitter's statements are true.

These cases are INCOMPLETE:

- The target can't be read, no longer exists, or no longer has the CID in `crossingTargetCID`. The records can't show whether it was changed later or never matched. This does not make the completion non-conformant.
- The intent is available, but no digest rule is defined for the target's lexicon, so the content could not be compared with what was authorized.
- The DID document of a signer can't be read. If it can be read and the `key` is not in it, the signature does not verify.
- The record is a public `crossing-intent`, and no completion that links to it is found in the emitter's repository (§5).

These cases do not change the result, and a checker states them:

- The intent of a completion is not published. §5 allows this, so its absence is not an unmade check. The checker says that the link, the grantor and what was authorized were not checked.
- `provenanceStatus` is `confirmed`, `contested` or `superseded`. The record is still what its emitter signed.
- The record has fields the lexicon does not define, or a signature `role` that is not registered.
- An entry in `signatures` is not an inline signature, or a record other than a `crossing-completion` has a `chainReference`. The checker says that it did not check them.

## Known limits

- Records of crossings that did not complete, and of blocked gate checks, can be shown only to parties the emitter gives them to. Their existence, their timing (author-declared) and whether the emitter's set of them is complete cannot be checked by anyone else. The public record shows only the completed crossings the emitter chose to publish or commit, so a gate that blocks and a gate that never blocks look the same from outside.
- Without a public anchor, the timing of those records, and of completed private crossings that were not committed, rests on author-declared time alone.
- An act can succeed without the emitter observing it, for example a write that landed after a timeout. A missing completion is not evidence that nothing crossed. Third parties cannot tell from an emitter's public records whether it failed to emit a completion it owed.
- Signatures and commitments cover a record including its status fields, so they verify against the version that was signed or committed. Holders keep that version.
- Where a crossing attempt is public by other means, the absence of a record reads as no response.
- Private governed crossings of record types other than substrate crossings have no public commitment yet.
- Access changes are not yet recordable (§8).
- A completion published without its intent shows that an unpublished intent exists. It does not show who authorized the crossing, or what was authorized.
- Whoever is given a private intent holds lasting, signed proof of what it says about the source, and can pass it on. The proof is of the emitter's statement, not of its truth.
- A countersignature from the target's owner shows that they signed the completion. It does not show that they agreed before the crossing.
- Nothing in a record shows whether the owner of a private source agreed to a private intent being shown.
- These rules do not yet say when a published intent may name a public source that belongs to someone else.
- A record makes no claim that its source was kept, or that the source's address still leads to anything.
- Public records can't show that an intent was written before the record that crossed. The times are author-declared, and a completion's link to its intent shows only that the intent existed when the completion was signed. If the record that crossed carries a hash of its intent, someone given that intent can check the order. If it carries none, as when these tools publish from a private source, nobody can confirm the order from the records, even with the intent in hand.

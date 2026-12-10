## What this site is

This site tracks the state of play on Bitcoin's move to post-quantum signatures. It covers which proposals exist and their status, what has happened and when, and what is confirmed rather than rumoured. It does not explain cryptography from scratch, and it says nothing about price. For explainers, see the links below.

## Neutrality

- Funded by reader donations; no sponsors and no affiliate links. If you find the tracker useful, [support it here]({{donate_url}}). Vendors (wallets, custodians, post-quantum security firms) are cited only for facts, and marked as vendors.
- Every camp in the legacy-coin debate gets its strongest argument. The status table never editorialises.
- Every timeline entry links to its source and carries a confirmation label (below).

## Confirmation labels

| Label | Meaning |
|---|---|
| **Primary** | We read the primary source: the mailing-list post, Delving Bitcoin thread, GitHub commit or PR, government or company page, paper, or the author's own post on X. |
| **Optech** | Taken from a Bitcoin Optech newsletter that links the primary source. |
| **Secondary** | News coverage only; the primary source was not found or not read. |
| **Unconfirmed** | Reported, but not verified. Treat it as a lead, not a fact. |

Some entries add a note: for example, that the primary is an X post, or that one detail within an otherwise primary entry is unconfirmed.

## Tracks

Timeline entries are filed under one track:

- **Bitcoin dev:** proposals, BIPs and mailing-list or Delving Bitcoin discussion.
- **Government:** NIST, NSA, CISA, the White House, regulators.
- **AI labs:** disclosures and research from AI companies.
- **Quantum:** quantum hardware and resource estimates.
- **Industry & market:** companies, consortia, executives and market moves.

## Corrections

Corrections are made in the data files and noted in the timeline or on the page concerned. To report an error, contact the maintainer with a link to the primary source.

- **2026-12-10:** first version, seeded from research done on 2026-12-10.
- **2026-12-10:** the 12-08 Google Quantum AI entry is now sourced to [the paper itself](https://arxiv.org/abs/2612.13694) (was `unconfirmed`, from a summary on X), and lists its authors.

## Other good resources

- [Bitcoin Optech: quantum resistance topic](https://bitcoinops.org/en/topics/quantum-resistance/). Every Optech item on the topic since 2018. Weekly, expert, neutral.
- [Delving Bitcoin: post-quantum tag](https://delvingbitcoin.org/tag/post-quantum). Where the live technical debate happens.
- [LearnBitcoin: Quantum and Bitcoin](https://learnbitcoin.com/rabbit-hole/quantum-and-bitcoin) and its [reader's guide to bitcoin-dev](https://www.learnbitcoin.com/archive/guides/post-quantum). The best plain-language explainer, kept current.
- [Presidio Bitcoin: Bitcoin's Quantum Readiness](https://presidiobtc.github.io/bitcoin-quantum/). The most complete single report.
- [pq-bitcoin.org](https://pq-bitcoin.org/). By the authors of the Chaincode report, being rebuilt as a general resource.
- [Chaincode Labs report (2025)](https://chaincode.com/bitcoin-post-quantum.pdf). The baseline most work cites.
- [pqtracker.xyz](https://pqtracker.xyz/). Post-quantum readiness across 38 chains.
- [ForkLog quantum hub](https://forklog.com/hub/en/quantum/). A running news feed.

## How it is built

The site is plain static HTML generated from YAML data files (`timeline.yaml`, `proposals.yaml` and others) by a small build script. There is a [feed](/feed.xml) of timeline entries.

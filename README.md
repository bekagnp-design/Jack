# Scroll to Earn (STE) · პროტოტიპი / prototype

> **მხოლოდ ტესტნეტი.** STE-ს არ აქვს ღირებულება, არაფერი იყიდება. რეალურ გაშვებამდე საჭიროა იურიდიული
> კონსულტაცია, ჯაჭვის დამოუკიდებელი უსაფრთხოების აუდიტი და რეალური ვალიდატორები.
>
> **Testnet only.** STE has no value and nothing is sold. A real launch needs legal advice, an external
> security audit of the chain, and real independent validators.

**ქართ.** კრიპტო სოციალური აპლიკაცია: მოკლე ვერტიკალური ვიდეოების ლენტა. ქვემოთ გადაფურცვლა =
შემდეგი პოსტი, მარჯვნივ = მოწონება, მარცხნივ = არ მომწონს. ყველა იღებს STE-ს პატიოსანი აქტივობისთვის; დიდი
ჯილდო ეძლევა კარგ გემოვნებას (ადრე მოწონებული პოსტი, რომელიც დღის ტოპში მოხვდა) და ავტორებს.
საკუთარი ბლოკჩეინი (BFT, 4 ვალიდატორი), ფიქსირებული მიწოდება 1 მილიარდი STE, საფულე მხოლოდ მოწყობილობაზე.

**EN.** A crypto social app: a feed of short vertical videos. Scroll = next, swipe right = like, swipe left = dislike.
Everyone earns STE for honest activity; big rewards go to good taste (liking early what becomes the day's top)
and to creators. Own blockchain written from scratch (permissioned BFT, 4 validators), fixed 1B STE supply,
non-custodial on-device wallet, media on our servers with SHA-256 hashes on chain.

## Repo

| Path | What |
|---|---|
| `packages/core` | chain core (isomorphic): crypto, encoding, state machine, rewards, consensus, simulator, RPC |
| `packages/node` | validator / full node, JSON-RPC, devnet |
| `packages/server` | media, registrar (phone + passkey), moderation oracle |
| `apps/mobile` | Expo app (iOS / Android / web), demo mode without servers |
| `apps/explorer` | web block explorer |
| `docs/` | [SYSTEM](docs/SYSTEM.md) (spec), [ARCHITECTURE](docs/ARCHITECTURE.md), [API](docs/API.md), [RUNBOOK](docs/RUNBOOK.md), [SECURITY](docs/SECURITY.md), [TOKENOMICS](docs/TOKENOMICS.md), [ROADMAP](docs/ROADMAP.md), [MODERATION_RULES](docs/MODERATION_RULES.md) |

```bash
npm install
npm test          # all workspaces
npm run build
npm run devnet    # 4 validators + RPC node (see docs/RUNBOOK.md)
```

Node >= 22.12. Status: v0.1 testnet prototype. Every module is implemented and the whole stack (devnet + server +
app in REAL mode + explorer) runs end to end on one machine: [RUNBOOK §12](docs/RUNBOOK.md). The app and the
explorer also run with no servers at all (DEMO mode: the real chain core runs inside the app / browser).

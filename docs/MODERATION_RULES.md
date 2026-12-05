# Scroll to Earn: moderation rules v1

The SHA-256 of this exact file (bytes as committed) is the chain parameter `params.moderation.rulesHash`.
Changing a single byte changes the hash, so a rules change is visible on chain. Served by the server at
`GET /v1/moderation/rules`. Categories match the on-chain `reason` enum.

<!-- lang:ka -->
## წესები (ვერსია 1)

Scroll to Earn არის სატესტო ქსელი (testnet): STE-ს არ აქვს ფასი.

აკრძალულია:
1. **spam** — სპამი: ერთი და იგივე შინაარსის მასობრივი გამოქვეყნება, ბმულების ფერმები, ხელოვნური ლაიქების თხოვნა.
2. **scam** — თაღლითობა: საიდუმლო ფრაზის ან პირადი გასაღების მოთხოვნა, „გააორმაგე შენი კრიპტო“, ყალბი აირდროპები, გარანტირებული მოგების დაპირება.
3. **nudity** — სიშიშვლე და სექსუალური შინაარსი.
4. **violence** — ძალადობის მუქარა ან მისი განდიდება, სისხლიანი სცენები.
5. **hate** — სიძულვილის ენა ეროვნების, რელიგიის, სქესის, შეზღუდული შესაძლებლობის ან სხვა ნიშნით.
6. **harassment** — შევიწროება, დამცირება, პირადი მონაცემების გამოქვეყნება (მისამართი, ტელეფონი).
7. **illegal** — უკანონო შინაარსი: ნარკოტიკების ან იარაღის გაყიდვა, ყალბი დოკუმენტები, ბავშვის სექსუალური ექსპლუატაცია (ასეთი მასალა დაუყოვნებლივ იშლება და ეცნობება შესაბამის ორგანოებს).
8. **copyright** — სხვისი ნამუშევრის გამოქვეყნება ნებართვის გარეშე.
9. **misinformation** — განზრახ ყალბი ინფორმაცია, რომელიც ზიანს აყენებს ჯანმრთელობას ან უსაფრთხოებას.
10. **other** — სხვა დარღვევა, რომელიც ზემოთ არ არის ჩამოთვლილი.

როგორ მუშაობს: ატვირთვისას ხელოვნური ინტელექტი ამოწმებს ფაილს; თუ მონიშნავს, პოსტი იმალება და იხსნება
საზოგადოების კენჭისყრა (24 საათი). მომხმარებლების საჩივრები ზღვარს მიღწევისას ასევე ხსნის კენჭისყრას (პოსტი ჩანს).
გადაწყვეტილებას იღებენ STE-ის მფლობელები ბლოკჩეინზე; „წაშლის“ შემთხვევაში ავტორის რეპუტაცია მცირდება და
ფაილი სერვერიდან იშლება. დამალული ან წაშლილი პოსტი ჯილდოს ვერ იღებს.

<!-- lang:en -->
## Rules (version 1)

Scroll to Earn is a testnet: STE has no value.

Not allowed:
1. **spam**: mass posting of the same content, link farms, begging for likes.
2. **scam**: asking for seed phrases or private keys, "double your crypto", fake airdrops, promises of guaranteed profit.
3. **nudity**: nudity and sexual content.
4. **violence**: threats of violence or glorifying it, gore.
5. **hate**: hate speech based on nationality, religion, gender, disability or similar traits.
6. **harassment**: bullying, humiliation, publishing personal data (home address, phone number).
7. **illegal**: illegal content: selling drugs or weapons, forged documents, child sexual exploitation (such material is deleted at once and reported to the authorities).
8. **copyright**: posting someone else's work without permission.
9. **misinformation**: deliberately false information that harms health or safety.
10. **other**: any other violation not listed above.

How it works: an AI checks every upload; if it flags the file, the post is hidden and a community vote
(24 hours) opens. User reports that reach the threshold also open a vote (the post stays visible).
STE holders decide on chain; on "remove" the author's reputation drops and the file is deleted from the
server. Hidden or removed posts earn no rewards.

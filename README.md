# Research Desk

**Live demo:** [ai-research-assistant-snowy-two.vercel.app](https://ai-research-assistant-snowy-two.vercel.app)

An AI research assistant. Describe a research idea or upload a draft paper, and Research Desk finds closely related papers, ranks and explains them, points out gaps, builds verified references and checks your draft for overlapping wording.

Everything it uses is free: open scholarly APIs, Groq's free AI tier and Vercel's free Hobby plan. There is no account or database. Your projects are saved in your own browser.

## Features

- **Search academic sources worldwide.** Every search runs in parallel across free scholarly indexes covering all fields and regions:
  - **OpenAlex**: 250M+ works from every field and country, including Springer, IEEE, Elsevier, Wiley, ACM and SciELO.
  - **Crossref**: 160M+ DOI records from 20,000+ publishers.
  - **Europe PMC**: all of PubMed and PubMed Central, plus bioRxiv/medRxiv preprints.
  - **Semantic Scholar**: 200M+ papers.
  - **arXiv**: physics, mathematics, CS, statistics, economics and biology preprints.
  - **DOAJ**: peer-reviewed open-access journals from 130 countries.
  - **HAL**: French and European research archive.
  - **ERIC**: education research.
  - **INSPIRE-HEP**: high-energy physics.
  - **J-STAGE**: Japanese journals.

  IEEE and Springer are always searched directly through their own Crossref records; with free keys, the **IEEE Xplore API** and **Springer Nature API** are used instead, and **CORE** (300M+ open-access papers) is added. Results are merged and de-duplicated by DOI and title. Each paper shows its title, authors, year, abstract, venue, publisher label, DOI, open-access and preprint status, which sources found it, and links to the DOI, publisher page, PDF and Google Scholar. Google Scholar has no public API, so the app links to it rather than scraping it. If the idea is written in another language, the AI adds a search in that language.
- **Rank related papers.** Results are first scored with BM25 keyword overlap. Then an AI rates the top 24 against your idea on a fixed 0–100 rubric and gives a one-line reason for each match. The UI calls this a relevance ranking and shows the rubric. It is not presented as a measured similarity percentage.
- **Read and explain papers.** The app finds a legal full text automatically. It tries structured PubMed Central XML, the open-access PDF and the arXiv version side by side, then OpenAlex's open-access locations, the publisher's landing page (following its `citation_pdf_url` tag) and (optionally) Unpaywall. If no open copy can be read, the summary uses the abstract and says so. The text is split into numbered passages by section and page. You can also upload a PDF you have access to. A file is used only if its title and authors match the paper, because open-access indexes sometimes link the wrong file. The summary covers the research question, methods, findings, contributions, conclusions and author-stated limitations. Points the AI inferred are listed separately with their reasoning, and a number that is not in the cited passage gets a warning. Every point links to the passage it came from, and links to passages that don't exist are dropped on the server.
- **Identify research gaps.** Limitations the authors state are shown with an exact quote, which the server checks word for word against the paper text; quotes that don't match are removed. Open-access full texts of the chosen papers are fetched first, since limitations are rarely stated in abstracts. AI-suggested follow-up questions are shown separately and labelled as AI suggestions.
- **Deep gap analysis.** Takes 2 to 6 papers and looks for loopholes the way a reviewer does. Code copies every value from the papers' own web tables, then lines up the numbers and reports conflicts, thin margins, missing spreads and missing comparisons. AI reads each paper against the same nine review questions, proposes gaps, and names the evidence for each. The app then searches for work that already answered each gap, and two reviewers from different model families try to prove it wrong. Surviving gaps come with an experiment to settle them; its expected outcomes are labelled as predictions. The run is saved after every step and can be continued.
- **Model values, side by side.** Groups the copied values by dataset and measure, with the split, the spread and a link to the source table. It warns when the split differs or is not stated.
- **Critical analysis.** Looks for weak points in sample size, data and bias, assumptions, generalisability, reproducibility and open questions. Each point needs a quote that the server finds word for word in the paper, and a second AI reading must agree that the quote proves the point. "Not reported" is allowed only for shared code, statistical uncertainty, sample size justification and ethics approval, after searching the whole loaded text for them. Anything else is dropped, and the number dropped is shown.
- **Compare papers.** Puts 2 to 4 papers side by side by aim, methods, data, results and limitations. Every entry rests on a checked quote; when the AI's wording goes further than the quote, the quote is shown instead. Agreements and contradictions need checked quotes from at least two papers. Possible research gaps are worded as questions and labelled as AI output.
- **Legal open copies.** For papers with no open copy in the search results, the app looks for one through OpenAlex, arXiv and (optionally) Unpaywall, and says which version it is. If there is none, it says the paper is paywalled, or that access is unconfirmed, and what was checked. It never links to unauthorised copies. arXiv links attached to a published paper are confirmed with arXiv, and wrong ones are removed.
- **Conferences and journals.** Upcoming computing conferences come from the open [ccf-deadlines](https://github.com/ccfddl/ccf-deadlines) list, with ranks from the official CORE (ICORE) export. "Check official website" reads the event's own site and quotes the dates, place, deadline and format it finds. Events in other fields come from [WikiCFP](http://www.wikicfp.com) (CC BY-SA 3.0) and are marked as user-submitted. Journals are found through OpenAlex by topic, with quartiles worked out from official Scopus percentiles. Anything without a source is shown as unconfirmed. Journal Impact Factors are licensed by Clarivate, so the app links to Clarivate instead of showing a number.
- **Author, co-author, title and DOI search.** Names are matched to OpenAlex author profiles, so results are that person's papers rather than anyone with a similar name. With several names, only papers they wrote together are shown, and the right profile can be picked by hand when a name is shared. Results can be limited to one publisher (IEEE, Springer, Elsevier, ACM, Wiley, MDPI, Taylor & Francis). These are exact matches, so they are not ranked by AI.
- **Citations.** References in APA, IEEE, MLA, Chicago, Harvard and Vancouver, plus BibTeX export. They are formatted from the DOI registration record (Crossref/DataCite) and marked as verified. doi.org has no Vancouver style, so Vancouver entries are built here from the same registry record. Papers without a DOI are formatted from search metadata and marked as unverified.
- **Draft similarity check.** Compares each sentence of your draft with the abstracts and full texts the project has loaded, using word 5-gram overlap. It shows strong, partial and quoted matches next to the matching source passage. It is a similarity check against sources the app can access, not a guarantee that work is free of plagiarism.
- **AI writing check.** Estimates how much of a draft reads as AI-generated. Two open detection models (TMR, trained on the RAID benchmark, and Mozilla Fakespot's RoBERTa detector) run in the browser with Transformers.js, so the text never leaves the device. The draft is split into paragraph-sized chunks. Quotations and the reference list are left out, and chunks under 40 words are not scored. A chunk is marked likely AI only when both models score it at 95% or more, and possibly AI when one model reaches 90%. Each chunk shows both scores. The models (about 250 MB) download once and are cached. No detector is fully accurate: in our test, 2 of 25 human-written pre-ChatGPT abstracts were marked likely AI. The app says so and presents the result as an estimate, not proof.
- **Responsible writing help.** Grammar, clarity, structure, and cited paraphrasing with a word-level diff. The prompts forbid inventing facts or citations, and the tool is not designed to disguise copied text or evade plagiarism detection.
- **Indexing labels.** Papers are labelled by publisher and source. DOAJ listing comes from OpenAlex. With a free Elsevier key, journal ISSNs are checked against Scopus. Otherwise Scopus status is left unchecked instead of being guessed.

## Tech stack

- Next.js 16 (App Router, Route Handlers), React 19 and TypeScript
- Tailwind CSS v4, Motion, lucide-react and sonner
- Zustand with IndexedDB persistence (idb-keyval), so all user data stays in the browser
- Zod for request validation and structured AI output
- Groq (`openai/gpt-oss-120b`, `gpt-oss-20b` and `qwen/qwen3.8-27b`) for AI features, and optionally free OpenRouter models for the deep analysis
- Transformers.js (ONNX Runtime Web) for the in-browser AI writing detectors
- unpdf for PDF text (on the server for open-access PDFs, in the browser for uploads), mammoth for DOCX, and diff for revision views
- Vitest for unit tests

## Run locally

```bash
npm install
cp .env.example .env.local   # add your free GROQ_API_KEY
npm run dev                  # http://localhost:3000
```

Without `GROQ_API_KEY`, the app still searches, ranks by keywords, builds citations and runs the draft check. AI ranking, explanations, gaps and writing help turn on once the key is set.

Other scripts: `npm test`, `npm run lint`, `npm run build`.

## Environment variables

| Variable | Needed | Purpose |
| --- | --- | --- |
| `GROQ_API_KEY` | For AI features | Free key from console.groq.com |
| `OPENALEX_API_KEY` | Optional | Raises OpenAlex's free daily quota |
| `SEMANTIC_SCHOLAR_API_KEY` | Optional | Avoids the shared rate limit |
| `CORE_API_KEY` | Optional | Search CORE's 300M+ open-access papers |
| `SPRINGER_API_KEY` | Optional | Springer Nature API search (without it, Springer's Crossref records are used) |
| `IEEE_API_KEY` | Optional | IEEE Xplore API search, with abstracts (without it, IEEE's Crossref records are used) |
| `ELSEVIER_API_KEY` | Optional | Scopus indexing check and quartiles for journals |
| `CONTACT_EMAIL` | Optional | Turns on Unpaywall lookups and Crossref's polite pool |
| `AI_REQUESTS_PER_10_MIN` | Optional | Per-IP limit on AI requests (default 60) |

## Deploy for free

1. Import the GitHub repository at vercel.com/new (Hobby plan).
2. Add `GROQ_API_KEY`, and any optional keys, under Environment Variables.
3. Deploy. No database or other services are needed.

## Project structure

```
src/
  app/api/        plan, search, rank, fulltext, access, explain, critique, compare, gaps, deep, cite, write, draft, venues, journals, status
  components/     App shell, Home, ProjectView and the workspace tabs
  lib/server/     Groq client, full-text finder, request helpers
  lib/server/sources/  One adapter per scholarly source, merging and the source registry
  lib/client/     Store, research pipeline, file reading
  lib/            Shared text tools, passage splitting, similarity check, citation helpers
```

## Limits to know

- Full text is available only for open-access papers or PDFs you upload. Some repositories (for example HAL and PubMed Central's PDF links) block automated downloads. The app says so and asks you to upload the file instead.
- Semantic Scholar's keyless pool is shared and often busy. A free key fixes this, and the other sources cover the gap meanwhile.
- Groq's free tier has per-minute token limits. When they are hit, the app falls back to another model or to keyword ranking and tells you.
- Checks lower the risk of wrong AI output but cannot remove it. Critical analysis and comparison are AI-generated: open the quoted passage before you rely on a point.
- Conference dates and formats change, and most events do not list a format. Confirm them on the official website. The conference list covers computing.
- Groq's free tier also has a daily request limit per model. A critical analysis or comparison uses two requests.
- A deep gap analysis takes several minutes and many AI requests. Groq's free plan allows 200,000 tokens a day for its largest model, shared by everyone who uses the site, so about three runs can use up a day. It stops with its progress saved.
- "No answer found" in the deep analysis means none in the papers searched, whose abstracts were read. It does not prove that nobody has done the work.
- Values are copied by code, but AI labels which dataset and measure a column shows, so a label can be wrong. Exact tables need a web version on arXiv or PubMed Central.
- The similarity check only sees the sources loaded in the project. It does not search the web or student-paper databases.
- The AI writing check is an estimate. Formal human writing is sometimes flagged, heavily rewritten AI text can pass, and it is reliable only for English.

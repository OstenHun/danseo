import { isDeepStrictEqual } from 'node:util';
import { DanseoError } from './index.js';
import { bibliographicIdentity, parseRis } from './ris.js';
import type { SelectedPaper } from './topic.js';

type Paper = Omit<SelectedPaper, 'number' | 'round' | 'note'>;

export type ImportReport = {
  message?: string;
  accepted: number[];
  skipped: { record: number; reason: string }[];
  combined: { record: number; into: number }[];
};

type BibliographicIdentity = ReturnType<typeof bibliographicIdentity>;

function sameWorkIdentifier(imported: BibliographicIdentity, known: BibliographicIdentity) {
  return (
    (imported.doi !== undefined && imported.doi === known.doi) ||
    (imported.arxiv !== undefined && imported.arxiv === known.arxiv)
  );
}

// Keep every matching key: an alias shared by two existing works must still be rejected.
class BibliographyIndex {
  private readonly keysByAlias = new Map<string, Set<string>>();
  private readonly historyByKey = new Map<string, BibliographicIdentity[]>();

  private aliases(identity: BibliographicIdentity, urls: string[] = []) {
    const aliases = [identity.source, ...urls].map((url) => 'source:' + url);
    if (identity.doi) aliases.push('doi:' + identity.doi);
    if (identity.arxiv) aliases.push('arxiv:' + identity.arxiv);
    return aliases;
  }

  add(identity: BibliographicIdentity) {
    const history = this.historyByKey.get(identity.key);
    if (history) history.push(identity);
    else this.historyByKey.set(identity.key, [identity]);
    for (const alias of this.aliases(identity)) {
      const keys = this.keysByAlias.get(alias);
      if (keys) keys.add(identity.key);
      else this.keysByAlias.set(alias, new Set([identity.key]));
    }
  }

  match(identity: BibliographicIdentity, urls: string[], record: number) {
    const matches = new Set<string>();
    if (this.historyByKey.has(identity.key)) matches.add(identity.key);
    for (const alias of this.aliases(identity, urls)) {
      for (const key of this.keysByAlias.get(alias) ?? []) matches.add(key);
    }
    if (matches.size > 1)
      throw new DanseoError('TOPIC', `RIS record ${record}: identifiers conflict across papers.`);
    const key = matches.values().next().value ?? identity.key;
    return { key, history: this.historyByKey.get(key) ?? [] };
  }
}

function knownIdentifier(
  identities: BibliographicIdentity[],
  field: 'doi' | 'arxiv',
  record: number,
) {
  const values = new Set(
    identities.map((identity) => identity[field]).filter((value) => value !== undefined),
  );
  if (values.size > 1)
    throw new DanseoError(
      'TOPIC',
      `RIS record ${record}: conflicting ${field === 'doi' ? 'DOI' : 'arXiv'} for the same paper.`,
    );
  return values.values().next().value;
}

function linkImportedPaper(
  paper: Paper,
  imported: BibliographicIdentity,
  urls: string[],
  key: string,
  history: BibliographicIdentity[],
  record: number,
) {
  const sameSource = history.filter(
    (known) => known.source === imported.source || urls.includes(known.source),
  );
  if (
    sameSource.length &&
    !sameSource.some((known) => known.title === imported.title) &&
    !history.some((known) => sameWorkIdentifier(imported, known))
  )
    throw new DanseoError(
      'TOPIC',
      `RIS record ${record}: the source is already registered for a different paper title.`,
    );
  const identities = [imported, ...history];
  const doi = knownIdentifier(identities, 'doi', record);
  const arxiv = knownIdentifier(identities, 'arxiv', record);
  paper.key = key;
  if (doi && !paper.doi) paper.doi = doi;
  if (arxiv && !paper.arxiv) paper.arxiv = arxiv;
}

type InputIdentity = {
  record: number;
  urls: string[];
  doi: string | undefined;
  arxiv: string | undefined;
  title: string;
};

function differingIdentifiers(first: InputIdentity, next: InputIdentity) {
  const differences = [];
  if (first.doi !== next.doi) differences.push('DOI');
  if (first.arxiv !== next.arxiv) differences.push('arXiv');
  if (!isDeepStrictEqual(first.urls, next.urls)) differences.push('source URLs');
  if (!first.doi && !first.arxiv && first.title !== next.title)
    differences.push('title at the same URL');
  return differences;
}

export function importBibliography(text: string, searches: { papers: Paper[] }[]) {
  const index = new BibliographyIndex();
  for (const search of searches) {
    for (const paper of search.papers) index.add(bibliographicIdentity(paper));
  }
  const acceptedByAlias = new Map<string, InputIdentity>();
  const report: ImportReport = { accepted: [], skipped: [], combined: [] };
  const papers: Paper[] = [];
  for (const entry of parseRis(text)) {
    const { record } = entry;
    if (!('paper' in entry)) {
      report.skipped.push({ record, reason: entry.reason });
      continue;
    }
    const { paper, urls } = entry;
    const raw = bibliographicIdentity(paper);
    const input = { record, urls, doi: raw.doi, arxiv: raw.arxiv, title: raw.title };
    // Compare identifiers supplied in this file, before linking can inherit historical metadata.
    // The source may be derived from a DOI, and different DOIs can normalize to one URL.
    const aliases = [raw.source, ...urls].map((url) => 'url:' + url);
    if (raw.doi) aliases.push('doi:' + raw.doi);
    if (raw.arxiv) aliases.push('arxiv:' + raw.arxiv);
    try {
      const { key, history } = index.match(raw, urls, record);
      aliases.push('key:' + key);
      const earlier = new Set(aliases.flatMap((alias) => acceptedByAlias.get(alias) ?? []));
      if (earlier.size > 1) {
        const numbers = [...earlier].map((other) => other.record);
        throw new DanseoError('TOPIC', `Identifiers conflict with records ${numbers.join(', ')}.`);
      }
      const first = earlier.values().next().value;
      if (first) {
        const differences = differingIdentifiers(first, input);
        if (differences.length)
          throw new DanseoError(
            'TOPIC',
            `Conflicting ${differences.join(', ')} with record ${first.record}.`,
          );
        report.combined.push({ record, into: first.record });
        continue;
      }
      linkImportedPaper(paper, raw, urls, key, history, record);
      for (const alias of aliases) acceptedByAlias.set(alias, input);
      papers.push(paper);
      report.accepted.push(record);
    } catch (error) {
      if (!(error instanceof DanseoError)) throw error;
      report.skipped.push({ record, reason: error.message });
    }
  }
  if (!papers.length && !report.skipped.length) report.message = 'No RIS records found.';
  return { papers, report };
}

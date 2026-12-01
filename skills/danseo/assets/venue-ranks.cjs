// Shared by the offline generator and its embedded browser view.
(() => {
  'use strict';
  const icoreScale = {
    grades: new Map([
      ['A*', 'Flagship conference in its field'],
      ['A', 'Excellent conference in its field'],
      ['B', 'Good to very good conference'],
      ['C', 'Ranked conference meeting basic peer-review standards'],
    ]),
    otherGrades: new Map([
      ['Australasian B', 'Regional B designation for an Australasian conference'],
      ['Australasian C', 'Regional C designation for an Australasian conference'],
      ['Unranked', 'The register lists this conference without an assigned rank'],
    ]),
    description: 'ICORE ranks apply to full papers published in the main conference track.',
    sourceUrl: 'https://www.core.edu.au/conference-portal',
    sourceLabel: 'Open official ICORE rank definitions ↗',
  };
  const jcrScale = {
    grades: new Map([
      ['Q1', 'Top 25% of the category by JIF rank'],
      ['Q2', 'Above 25% through 50% by JIF rank'],
      ['Q3', 'Above 50% through 75% by JIF rank'],
      ['Q4', 'Below the top 75% by JIF rank'],
    ]),
    description:
      'JCR divides a journal’s Journal Impact Factor (JIF) rank by the number of journals in its subject category. Quartiles can differ by category.',
    sourceUrl:
      'https://supportcenter.clarivate.com/s/article/Journal-Citation-Reports-Quartile-rankings-and-other-metrics?language=en_US',
    sourceLabel: 'Open Clarivate’s quartile definitions ↗',
  };
  const norwegianScale = {
    grades: new Map([
      ['Level 2', 'Academic publication venue approved at the highest level'],
      ['Level 1', 'Approved academic publication venue meeting the basic criteria'],
    ]),
    otherGrades: new Map([['Level 0', 'Not approved as an academic publication venue']]),
    linkObservedGrades: true,
    sourceUrl:
      'https://kanalregister.hkdir.no/en/informasjonsartikler/levels-and-changes-in-levels',
    sourceLabel: 'Open official Norwegian Register level definitions ↗',
  };
  const isIcore = (scheme) => /^(?:CORE|ICORE)$/i.test(scheme);
  const isJcr = (scheme) => /^JCR$/i.test(scheme.trim());
  function venueRankScale(scheme) {
    scheme = scheme.trim();
    if (isIcore(scheme)) return icoreScale;
    if (isJcr(scheme)) return jcrScale;
    if (/^Norwegian Register$/i.test(scheme)) return norwegianScale;
  }
  function linkedVenueRank(ranking, sources) {
    if (!ranking) return undefined;
    const venueUrl = sources.get(ranking.venue_source_id)?.url;
    const rankingUrl = sources.get(ranking.source_id)?.url;
    if (!venueUrl || !rankingUrl) return undefined;
    const scale = venueRankScale(ranking.scheme);
    if (!scale) return ranking;
    if (!scale.grades.has(ranking.rank) && !scale.otherGrades?.has(ranking.rank)) return undefined;
    if (scale === icoreScale) {
      const source = new URL(rankingUrl);
      if (
        venueUrl === rankingUrl ||
        source.origin !== 'https://portal.core.edu.au' ||
        !/^\/conf-ranks\/\d+\/?$/.test(source.pathname)
      )
        return undefined;
      return { ...ranking, top_tier: ranking.rank === 'A*' };
    }
    return { ...ranking, top_tier: scale === norwegianScale && ranking.rank === 'Level 2' };
  }
  const rules = { linkedVenueRank, venueRankScale, isJcr };
  if (typeof module !== 'undefined' && module.exports) module.exports = rules;
  else globalThis.window.DanseoVenueRanks = rules;
})();

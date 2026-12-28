import type { DatabaseSync } from 'node:sqlite'

// Stable counts at the snapshot boundary. Do not consult the current clock or
// expose content, individual reports, lease tokens or provider data in receipts.
export function recoveryStats(db: DatabaseSync) {
  const count = (from: string) => Number(db.prepare('SELECT count(*) AS n FROM ' + from).get()!.n)
  const version = count('schema_migrations')
  const has = (n: number, from: string) => version >= n ? count(from) : null

  // Check publication invariants even when the same broken data exists on both sides.
  if (count('publications') !== count('published_reports') ||
      count('(SELECT report_id FROM publications GROUP BY report_id HAVING max(version) <> count(*))') ||
      count(`published_reports d WHERE d.reviewedAt > d.publishedAt OR d.cutoff > d.reviewedAt
        OR NOT EXISTS (SELECT 1 FROM parts WHERE draft_id=d.draftId AND kind='summary')
        OR NOT EXISTS (SELECT 1 FROM parts WHERE draft_id=d.draftId AND kind='body')`) ||
      count(`citations c JOIN drafts d ON d.id=c.draft_id
        JOIN observations o ON o.id=c.observation_id JOIN releases r ON r.id=o.release_id
        WHERE r.known_at > d.cutoff`)) throw Error('invalid_report_history')

  return {
    migrations: version,
    archive: {
      reports: count('reports'),
      publishedReports: count('(SELECT DISTINCT report_id FROM publications)'),
      publishedVersions: count('publications'),
      reservations: has(15, 'reserved_reports'),
      reviews: count('reviews'),
      citations: count('citations'),
      publishedCitations: count('citations JOIN publications USING(draft_id)'),
      charts: count("parts WHERE kind='chart'"),
      publishedCharts: count("parts JOIN publications USING(draft_id) WHERE kind='chart'"),
      allocations: count("parts WHERE kind='allocation'"),
      ...(version >= 16 && {
        revisionPlans: count('report_revisions'),
        revisionDecisions: count('revision_decisions'),
        allocationChecks: count('allocation_checks'),
      }),
      observations: count('observations'),
      flashes: has(13, 'event_flashes'),
      frozenPackets: has(14, 'research_packets'),
      modelCalls: has(14, 'research_calls'),
      callsWithoutResult: has(14, 'research_calls c LEFT JOIN research_results r ON r.call_id=c.id WHERE r.call_id IS NULL'),
    },
    tasks: {
      queued: count("job_status WHERE state='queued'"),
      running: count("job_status WHERE state='running'"),
      retryable: count("job_status WHERE state='retryable'"),
      failed: count("job_status WHERE state='failed'"),
      succeeded: count("job_status WHERE state='succeeded'"),
      // The collector persists intent before it creates a jobs row.
      unclaimedWindows: has(10, `resident_tasks t LEFT JOIN jobs j ON j.key=t.job_key
        WHERE t.retired IS NULL AND j.key IS NULL`),
      pendingResearch: has(11, `research_queue q JOIN job_status j ON j.key=q.job_key
        WHERE j.state IN ('queued','running','retryable')
          AND NOT EXISTS (SELECT 1 FROM research_queue next
            WHERE next.report_id=q.report_id AND next.revision>q.revision)`),
      approvedUnpublished: count(`reviews v LEFT JOIN publications p USING(draft_id)
        WHERE v.verdict='approved' AND p.draft_id IS NULL`),
    },
  }
}

import { integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core'

// Migrations own the constraints. These mappings keep the application fields typed.
export const sources = sqliteTable('sources', {
  id: text().primaryKey(),
  name: text().notNull(),
  usage: text().notNull(),
})

const definition = () => ({
  indicatorId: text('indicator_id').notNull(),
  validFrom: text('valid_from').notNull(),
})

export const indicators = sqliteTable('indicators', {
  id: text().notNull(),
  validFrom: text('valid_from').notNull(),
  family: text().notNull(),
  economy: text().notNull(),
  dimension: text().notNull(),
  name: text().notNull(),
  basis: text().notNull(),
  unit: text().notNull(),
  frequency: text().notNull(),
  change: text().notNull(),
  adjustment: text().notNull(),
  annualized: integer({ mode: 'boolean' }).notNull(),
  sourceId: text('source_id').notNull(),
  level: text({ enum: ['S', 'A', 'B'] }).notNull(),
})

const event = () => ({ family: text().notNull(), period: text().notNull() })
export const events = sqliteTable('events', event())

export const releases = sqliteTable('releases', {
  id: integer().primaryKey(),
  ...event(),
  vintage: text().notNull(),
  sourceId: text('source_id').notNull(),
  url: text().notNull(),
  locator: text().notNull(),
  zone: text().notNull(),
  plannedAt: text('planned_at'),
  releasedAt: text('released_at'),
  firstSeenAt: text('first_seen_at'),
  knownAt: text('known_at').notNull(),
  timeBasis: text('time_basis').notNull(),
})

export const observations = sqliteTable('observations', {
  id: integer().primaryKey(),
  releaseId: integer('release_id').notNull(),
  ...definition(),
  period: text().notNull(),
  scope: text().notNull().default(''),
  value: real().notNull(),
  previous: real(),
  before: real(),
})

export const forecasts = sqliteTable('forecasts', {
  ...event(),
  ...definition(),
  plannedAt: text('planned_at').notNull(),
  sourceId: text('source_id').notNull(),
  series: text().notNull(),
  kind: text({ enum: ['vendor', 'survey'] }).notNull(),
  capturedAt: text('captured_at').notNull(),
  surveyCutoff: text('survey_cutoff'),
  value: real().notNull(),
  details: text({ mode: 'json' }).$type<Record<string, unknown>>().notNull(),
})

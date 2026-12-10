import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
    collectProfileGroups,
    filterProfiles,
    flattenVisibleGroupedProfiles,
    groupFilterKey,
    groupProfilesIntoSections,
    normalizeProfileGroup,
    sortProfiles,
} from '../src/core/profileGrouping'
import { ProfileSummary } from '../src/types'

const SAMPLE_PROFILES: ProfileSummary[] = [
    { id: 'local:default', name: 'OS Default', type: 'local', group: 'Local', description: '/bin/zsh' },
    { id: 'ssh-prod-10', name: 'prod-api-10', type: 'ssh', group: 'Zone 10', description: null, host: '10.0.10.1', port: 22, user: 'ops' },
    { id: 'ssh-prod-2', name: 'prod-api-2', type: 'ssh', group: 'Zone 2', description: null, host: '10.0.2.1', port: 2222, user: 'ops' },
    { id: 'ssh-prod-a', name: 'prod-db-1', type: 'ssh', group: 'Production', description: null, host: '10.0.1.10', port: 22, user: 'dba' },
    { id: 'ssh-prod-b', name: 'prod-web-1', type: 'ssh', group: 'Production', description: null, host: '10.0.1.20', port: 22, user: 'web' },
    { id: 'ssh-ungrouped', name: 'sandbox-box', type: 'ssh', group: null, description: null, host: '192.168.1.50', port: 22, user: 'dev' },
    { id: 'local-blank', name: 'Bash Blank Group', type: 'local', group: '   ', description: '/bin/bash' },
]

describe('profileGrouping', () => {
    it('normalizes blank or whitespace-only group names to null', () => {
        assert.equal(normalizeProfileGroup('  Production  '), 'Production')
        assert.equal(normalizeProfileGroup('   '), null)
        assert.equal(normalizeProfileGroup(null), null)
        assert.equal(normalizeProfileGroup(undefined), null)
    })

    it('filters profiles by type, group, ungrouped, and search query', () => {
        const prodOnly = filterProfiles(SAMPLE_PROFILES, '', 'all', { kind: 'named', name: 'Production' })
        assert.deepEqual(prodOnly.map(p => p.id), ['ssh-prod-a', 'ssh-prod-b'])

        const ungroupedOnly = filterProfiles(SAMPLE_PROFILES, '', 'all', { kind: 'ungrouped' })
        assert.deepEqual(ungroupedOnly.map(p => p.id), ['ssh-ungrouped', 'local-blank'])

        const ungroupedSsh = filterProfiles(SAMPLE_PROFILES, '', 'ssh', { kind: 'ungrouped' })
        assert.deepEqual(ungroupedSsh.map(p => p.id), ['ssh-ungrouped'])

        const prodQuery = filterProfiles(SAMPLE_PROFILES, 'dba@10.0.1.10', 'ssh', { kind: 'named', name: 'Production' })
        assert.deepEqual(prodQuery.map(p => p.id), ['ssh-prod-a'])
    })

    it('collects group buckets with natural numeric ordering and retains active zero-count group', () => {
        const summary = collectProfileGroups(SAMPLE_PROFILES, '', 'all', { kind: 'all' })
        assert.equal(summary.hasNamedGroups, true)
        assert.equal(summary.totalCount, 7)
        assert.deepEqual(
            summary.buckets.map(b => [b.name, b.count]),
            [
                ['Local', 1],
                ['Production', 2],
                ['Zone 2', 1],
                ['Zone 10', 1],
                [null, 2],
            ],
        )

        const activeEmpty = collectProfileGroups(SAMPLE_PROFILES, 'sandbox', 'ssh', { kind: 'named', name: 'Production' })
        assert.equal(activeEmpty.totalCount, 1)
        const prodBucket = activeEmpty.buckets.find(b => b.name === 'Production')
        assert.ok(prodBucket)
        assert.equal(prodBucket.count, 0)
    })

    it('reports hasNamedGroups=false when every profile is ungrouped', () => {
        const ungroupedOnly = SAMPLE_PROFILES.filter(p => normalizeProfileGroup(p.group) === null)
        const summary = collectProfileGroups(ungroupedOnly, '', 'all', { kind: 'all' })
        assert.equal(summary.hasNamedGroups, false)
        assert.equal(summary.totalCount, 2)
    })

    it('groups profiles into ordered sections and flattens respecting collapsed state', () => {
        const sorted = sortProfiles(SAMPLE_PROFILES)
        const sections = groupProfilesIntoSections(sorted)
        assert.deepEqual(
            sections.map(s => s.name),
            ['Local', 'Production', 'Zone 2', 'Zone 10', null],
        )
        assert.deepEqual(sections[1].profiles.map(p => p.id), ['ssh-prod-a', 'ssh-prod-b'])

        const collapsed = new Set<string>([groupFilterKey({ kind: 'named', name: 'Production' })])
        const visibleCollapsed = flattenVisibleGroupedProfiles(sections, collapsed, false)
        assert.equal(visibleCollapsed.some(p => p.group === 'Production'), false)
        assert.equal(visibleCollapsed.length, 5)

        const visibleForced = flattenVisibleGroupedProfiles(sections, collapsed, true)
        assert.equal(visibleForced.length, 7)
    })
})

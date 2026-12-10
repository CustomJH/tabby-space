import { ProfileSummary } from '../types'

export type ProfileFilterKind = 'all' | 'ssh' | 'local'
export type ProfileViewMode = 'list' | 'grouped'

export type ProfileGroupFilter =
    | { kind: 'all' }
    | { kind: 'ungrouped' }
    | { kind: 'named', name: string }

export interface ProfileGroupBucket {
    filter: Exclude<ProfileGroupFilter, { kind: 'all' }>
    key: string
    name: string | null
    count: number
}

export interface ProfileGroupSummary {
    hasNamedGroups: boolean
    totalCount: number
    buckets: ProfileGroupBucket[]
}

export interface ProfileGroupSection {
    key: string
    name: string | null
    profiles: ProfileSummary[]
}

const ALL_FILTER: ProfileGroupFilter = { kind: 'all' }

export function normalizeProfileGroup (group: string | null | undefined): string | null {
    const trimmed = typeof group === 'string' ? group.trim() : ''
    return trimmed.length > 0 ? trimmed : null
}

export function groupFilterKey (filter: ProfileGroupFilter): string {
    if (filter.kind === 'named') {
        return `named:${filter.name}`
    }
    return filter.kind
}

export function isSameGroupFilter (a: ProfileGroupFilter, b: ProfileGroupFilter): boolean {
    if (a.kind !== b.kind) {
        return false
    }
    if (a.kind === 'named' && b.kind === 'named') {
        return a.name === b.name
    }
    return true
}

export function compareGroupNames (a: string, b: string): number {
    return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
}

export function sortProfiles (list: ProfileSummary[]): ProfileSummary[] {
    return [...list].sort((a, b) => {
        const score = (p: ProfileSummary): number => {
            if (p.id === 'local:default') {
                return 0
            }
            if (p.type.toLowerCase() === 'ssh') {
                return 1
            }
            if (p.type.toLowerCase() === 'local') {
                return 2
            }
            return 3
        }
        const diff = score(a) - score(b)
        return diff !== 0 ? diff : a.name.localeCompare(b.name)
    })
}

export function formatProfileTarget (profile: ProfileSummary, localShellLabel = 'Local shell'): string {
    if (profile.host) {
        const userPrefix = profile.user ? `${profile.user}@` : ''
        const portSuffix = profile.port && profile.port !== 22 ? `:${profile.port}` : ''
        return `${userPrefix}${profile.host}${portSuffix}`
    }
    if (profile.description) {
        return profile.description
    }
    const group = normalizeProfileGroup(profile.group)
    if (group) {
        return group
    }
    return profile.type.toLowerCase() === 'local' ? localShellLabel : profile.type
}

export function filterProfiles (
    list: ProfileSummary[],
    query: string,
    kind: ProfileFilterKind,
    groupFilter: ProfileGroupFilter = ALL_FILTER,
): ProfileSummary[] {
    const needle = query.trim().toLowerCase()
    return list.filter(p => {
        const type = p.type.toLowerCase()
        if (kind === 'ssh' && type !== 'ssh') {
            return false
        }
        if (kind === 'local' && type !== 'local') {
            return false
        }
        const group = normalizeProfileGroup(p.group)
        if (groupFilter.kind === 'ungrouped' && group !== null) {
            return false
        }
        if (groupFilter.kind === 'named' && group !== groupFilter.name) {
            return false
        }
        if (!needle) {
            return true
        }
        const formatted = formatProfileTarget(p)
        const haystack = `${p.name} ${p.user ?? ''} ${p.host ?? ''} ${formatted} ${group ?? ''} ${p.description ?? ''} ${type}`.toLowerCase()
        return haystack.includes(needle)
    })
}

export function collectProfileGroups (
    list: ProfileSummary[],
    query: string,
    kind: ProfileFilterKind,
    activeFilter: ProfileGroupFilter = ALL_FILTER,
): ProfileGroupSummary {
    const hasNamedGroups = list.some(p => normalizeProfileGroup(p.group) !== null)
    const scoped = filterProfiles(list, query, kind, ALL_FILTER)
    const namedCounts = new Map<string, number>()
    let ungroupedCount = 0

    for (const profile of scoped) {
        const group = normalizeProfileGroup(profile.group)
        if (group === null) {
            ungroupedCount++
        } else {
            namedCounts.set(group, (namedCounts.get(group) ?? 0) + 1)
        }
    }

    // Keep an active zero-count chip visible so the user sees why the table is empty and can clear it.
    if (activeFilter.kind === 'named' && !namedCounts.has(activeFilter.name)) {
        namedCounts.set(activeFilter.name, 0)
    }

    const buckets: ProfileGroupBucket[] = Array.from(namedCounts.entries())
        .sort(([a], [b]) => compareGroupNames(a, b))
        .map(([name, count]) => {
            const filter: ProfileGroupFilter = { kind: 'named', name }
            return { filter, key: groupFilterKey(filter), name, count }
        })

    if (ungroupedCount > 0 || activeFilter.kind === 'ungrouped') {
        const filter: ProfileGroupFilter = { kind: 'ungrouped' }
        buckets.push({ filter, key: groupFilterKey(filter), name: null, count: ungroupedCount })
    }

    return { hasNamedGroups, totalCount: scoped.length, buckets }
}

export function groupProfilesIntoSections (matched: ProfileSummary[]): ProfileGroupSection[] {
    const namedMap = new Map<string, ProfileSummary[]>()
    const ungrouped: ProfileSummary[] = []

    for (const profile of matched) {
        const group = normalizeProfileGroup(profile.group)
        if (group === null) {
            ungrouped.push(profile)
            continue
        }
        const bucket = namedMap.get(group)
        if (bucket) {
            bucket.push(profile)
        } else {
            namedMap.set(group, [profile])
        }
    }

    const sections: ProfileGroupSection[] = Array.from(namedMap.entries())
        .sort(([a], [b]) => compareGroupNames(a, b))
        .map(([name, profiles]) => ({
            key: groupFilterKey({ kind: 'named', name }),
            name,
            profiles,
        }))

    if (ungrouped.length > 0) {
        sections.push({ key: 'ungrouped', name: null, profiles: ungrouped })
    }
    return sections
}

export function flattenVisibleGroupedProfiles (
    sections: ProfileGroupSection[],
    collapsedKeys: ReadonlySet<string>,
    forceExpandAll: boolean,
): ProfileSummary[] {
    const visible: ProfileSummary[] = []
    for (const section of sections) {
        if (!forceExpandAll && collapsedKeys.has(section.key)) {
            continue
        }
        visible.push(...section.profiles)
    }
    return visible
}

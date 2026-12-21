const SVG_NS = 'http://www.w3.org/2000/svg'

// Static markup exported solely for Tabby's ToolbarButtonProvider.icon contract.
export const SPACE_TRIGGER_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="15.5" height="15.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="7" height="7" rx="1"/><rect x="13.5" y="3.5" width="7" height="7" rx="1"/><rect x="3.5" y="13.5" width="7" height="7" rx="1"/><rect x="13.5" y="13.5" width="7" height="7" rx="1"/></svg>'

interface SvgNodeSpec {
    tag: 'rect' | 'path' | 'circle' | 'polyline'
    attrs: Record<string, string>
}

function createSvgElement (
    width: string,
    height: string,
    strokeWidth: string,
    nodes: SvgNodeSpec[],
): SVGSVGElement {
    const svg = document.createElementNS(SVG_NS, 'svg')
    svg.setAttribute('width', width)
    svg.setAttribute('height', height)
    svg.setAttribute('viewBox', '0 0 24 24')
    svg.setAttribute('fill', 'none')
    svg.setAttribute('stroke', 'currentColor')
    svg.setAttribute('stroke-width', strokeWidth)
    svg.setAttribute('stroke-linecap', 'round')
    svg.setAttribute('stroke-linejoin', 'round')
    for (const spec of nodes) {
        const el = document.createElementNS(SVG_NS, spec.tag)
        for (const [k, v] of Object.entries(spec.attrs)) {
            el.setAttribute(k, v)
        }
        svg.appendChild(el)
    }
    return svg
}

export function createSpacesGridSvg (): SVGSVGElement {
    return createSvgElement('15.5', '15.5', '1.85', [
        { tag: 'rect', attrs: { x: '3.5', y: '3.5', width: '7', height: '7', rx: '1' } },
        { tag: 'rect', attrs: { x: '13.5', y: '3.5', width: '7', height: '7', rx: '1' } },
        { tag: 'rect', attrs: { x: '3.5', y: '13.5', width: '7', height: '7', rx: '1' } },
        { tag: 'rect', attrs: { x: '13.5', y: '13.5', width: '7', height: '7', rx: '1' } },
    ])
}

export function createSearchSvg (): SVGSVGElement {
    return createSvgElement('14', '14', '1.8', [
        { tag: 'circle', attrs: { cx: '11', cy: '11', r: '7.5' } },
        { tag: 'path', attrs: { d: 'm20 20-3.8-3.8' } },
    ])
}

export function createCheckSvg (): SVGSVGElement {
    return createSvgElement('13', '13', '2.6', [
        { tag: 'polyline', attrs: { points: '20 6 9 17 4 12' } },
    ])
}

export function createPlusSvg (): SVGSVGElement {
    return createSvgElement('18', '18', '1.8', [
        { tag: 'path', attrs: { d: 'M12 5v14' } },
        { tag: 'path', attrs: { d: 'M5 12h14' } },
    ])
}

export function createHistorySvg (): SVGSVGElement {
    return createSvgElement('14', '14', '1.85', [
        { tag: 'circle', attrs: { cx: '12', cy: '12', r: '8.5' } },
        { tag: 'polyline', attrs: { points: '12 7.5 12 12 15.2 14' } },
    ])
}

export function createChevronSvg (direction: 'down' | 'up' = 'down'): SVGSVGElement {
    return createSvgElement('12', '12', '2', [
        {
            tag: 'polyline',
            attrs: {
                points: direction === 'down' ? '6 9 12 15 18 9' : '6 15 12 9 18 15',
            },
        },
    ])
}

export function wrapSvgIcon (svg: SVGSVGElement, className?: string): HTMLSpanElement {
    const span = document.createElement('span')
    span.className = className ? `ts-svg ${className}` : 'ts-svg'
    span.setAttribute('aria-hidden', 'true')
    span.appendChild(svg)
    return span
}

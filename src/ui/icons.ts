const SVG_NS = 'http://www.w3.org/2000/svg'

// Static markup exported solely for Tabby's ToolbarButtonProvider.icon contract.
export const SPACE_TRIGGER_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="15.5" height="15.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="7" height="7" rx="1"/><rect x="13.5" y="3.5" width="7" height="7" rx="1"/><rect x="3.5" y="13.5" width="7" height="7" rx="1"/><rect x="13.5" y="13.5" width="7" height="7" rx="1"/></svg>'

interface SvgNodeSpec {
    tag: 'rect' | 'path' | 'circle' | 'polyline' | 'line'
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

export function createCloseSvg (): SVGSVGElement {
    return createSvgElement('12', '12', '2', [
        { tag: 'path', attrs: { d: 'M6 6l12 12' } },
        { tag: 'path', attrs: { d: 'M18 6L6 18' } },
    ])
}

export function createHistorySvg (): SVGSVGElement {
    return createSvgElement('14', '14', '1.85', [
        { tag: 'circle', attrs: { cx: '12', cy: '12', r: '8.5' } },
        { tag: 'polyline', attrs: { points: '12 7.5 12 12 15.2 14' } },
    ])
}

export function createPulseSvg (): SVGSVGElement {
    return createSvgElement('12.5', '12.5', '1.9', [
        { tag: 'path', attrs: { d: 'M2.5 12h3.2l2.1-5.5 3.6 11 2.4-5.5h7.7' } },
    ])
}

export function createWarnTriangleSvg (): SVGSVGElement {
    return createSvgElement('12.5', '12.5', '1.85', [
        { tag: 'path', attrs: { d: 'M10.3 4.2 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0Z' } },
        { tag: 'line', attrs: { x1: '12', y1: '9.5', x2: '12', y2: '13.5' } },
        { tag: 'circle', attrs: { cx: '12', cy: '17', r: '0.6', fill: 'currentColor' } },
    ])
}

export function createTerminalPromptSvg (): SVGSVGElement {
    return createSvgElement('12.5', '12.5', '1.9', [
        { tag: 'polyline', attrs: { points: '4.5 7 9.5 12 4.5 17' } },
        { tag: 'line', attrs: { x1: '11.5', y1: '17', x2: '19.5', y2: '17' } },
    ])
}

/** Action-kind 12px stroke icon for HUD and Timeline rows. */
export function createActionKindSvg (actionKind: string, tool?: string): SVGSVGElement {
    switch (actionKind) {
        case 'exec':
            return createSvgElement('12', '12', '1.9', [
                { tag: 'polyline', attrs: { points: '4.5 7 9.5 12 4.5 17' } },
                { tag: 'line', attrs: { x1: '11.5', y1: '17', x2: '19.5', y2: '17' } },
            ])
        case 'input':
            return createSvgElement('12', '12', '1.8', [
                { tag: 'rect', attrs: { x: '2.5', y: '5.5', width: '19', height: '13', rx: '2' } },
                { tag: 'line', attrs: { x1: '6.5', y1: '9.5', x2: '6.5', y2: '9.5' } },
                { tag: 'line', attrs: { x1: '10.5', y1: '9.5', x2: '10.5', y2: '9.5' } },
                { tag: 'line', attrs: { x1: '14.5', y1: '9.5', x2: '14.5', y2: '9.5' } },
                { tag: 'line', attrs: { x1: '17.5', y1: '9.5', x2: '17.5', y2: '9.5' } },
                { tag: 'line', attrs: { x1: '7.5', y1: '14', x2: '16.5', y2: '14' } },
            ])
        case 'signal':
            return createSvgElement('12', '12', '1.85', [
                { tag: 'rect', attrs: { x: '5.5', y: '5.5', width: '13', height: '13', rx: '2' } },
            ])
        case 'read':
            return createSvgElement('12', '12', '1.85', [
                { tag: 'circle', attrs: { cx: '11', cy: '11', r: '6.8' } },
                { tag: 'path', attrs: { d: 'm19.5 19.5-3.4-3.4' } },
            ])
        case 'wait':
            return createSvgElement('12', '12', '1.85', [
                { tag: 'circle', attrs: { cx: '12', cy: '12', r: '8' } },
                { tag: 'circle', attrs: { cx: '12', cy: '12', r: '2.4' } },
            ])
        case 'sftp_transfer':
            if (tool === 'sftp_download') {
                return createSvgElement('12', '12', '1.85', [
                    { tag: 'path', attrs: { d: 'M12 4.5v10.5' } },
                    { tag: 'polyline', attrs: { points: '7.5 11 12 15.5 16.5 11' } },
                    { tag: 'path', attrs: { d: 'M5 19.5h14' } },
                ])
            }
            return createSvgElement('12', '12', '1.85', [
                { tag: 'path', attrs: { d: 'M12 15.5V5' } },
                { tag: 'polyline', attrs: { points: '7.5 9 12 4.5 16.5 9' } },
                { tag: 'path', attrs: { d: 'M5 19.5h14' } },
            ])
        case 'sftp_file':
            if (tool === 'sftp_write') {
                return createSvgElement('12', '12', '1.85', [
                    { tag: 'path', attrs: { d: 'M12 20h8.5' } },
                    { tag: 'path', attrs: { d: 'M16.2 4.2a2 2 0 0 1 2.8 2.8L8.2 17.8 4 19l1.2-4.2Z' } },
                ])
            }
            return createSvgElement('12', '12', '1.85', [
                { tag: 'path', attrs: { d: 'M5 6.5h14' } },
                { tag: 'path', attrs: { d: 'M5 12h14' } },
                { tag: 'path', attrs: { d: 'M5 17.5h9.5' } },
            ])
        case 'session':
            return createSvgElement('12', '12', '1.85', [
                { tag: 'path', attrs: { d: 'M19 12a7 7 0 1 1-2.1-5' } },
                { tag: 'polyline', attrs: { points: '19 4.5 19 8.5 15 8.5' } },
            ])
        case 'tab':
            return createSvgElement('12', '12', '1.8', [
                { tag: 'rect', attrs: { x: '3.5', y: '4.5', width: '17', height: '15', rx: '2' } },
                { tag: 'line', attrs: { x1: '3.5', y1: '9.5', x2: '20.5', y2: '9.5' } },
            ])
        case 'approval':
            return createWarnTriangleSvg()
        default:
            return createSvgElement('12', '12', '1.85', [
                { tag: 'circle', attrs: { cx: '12', cy: '12', r: '6.5' } },
            ])
    }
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

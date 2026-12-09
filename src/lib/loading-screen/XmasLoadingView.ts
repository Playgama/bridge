/*
 * This file is part of Playgama Bridge.
 *
 * Playgama Bridge is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Lesser General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * any later version.
 *
 * Playgama Bridge is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU Lesser General Public License for more details.
 *
 * You should have received a copy of the GNU Lesser General Public License
 * along with Playgama Bridge. If not, see <https://www.gnu.org/licenses/>.
 */

import {
    LOADING_SCREEN_PLAYGAMA_ACCENT_COLOR,
    LOADING_SCREEN_PLAYGAMA_DONE_LOGO_COLOR,
    LOADING_SCREEN_PLAYGAMA_LOGO_WIDTH,
    LOADING_SCREEN_PLAYGAMA_LOGO_HEIGHT,
    LOADING_SCREEN_PLAYGAMA_LOGO_PATHS,
    LOADING_SCREEN_PLAYGAMA_STATE as STATE,
    LOADING_SCREEN_XMAS_RED_COLOR,
    LOADING_SCREEN_XMAS_GREEN_COLOR,
    LOADING_SCREEN_XMAS_SKY_COLOR,
    LOADING_SCREEN_XMAS_PINE_COLOR,
    LOADING_SCREEN_XMAS_GOLDEN_COLOR,
    LOADING_SCREEN_XMAS_LETTER_SYMBOL_ID,
    LOADING_SCREEN_XMAS_LOGO_CLIP_ID,
    LOADING_SCREEN_XMAS_RING_CLIP_ID,
    LOADING_SCREEN_XMAS_LOGO_CLIP_PATHS,
    LOADING_SCREEN_XMAS_RING_CLIP_PATH,
    LOADING_SCREEN_XMAS_BURST_DELAY,
    LOADING_SCREEN_XMAS_BURST_DURATION,
    LOADING_SCREEN_XMAS_BURST_SCALE,
    LOADING_SCREEN_XMAS_CONFETTI_DURATION,
    LOADING_SCREEN_XMAS_CONFETTI,
} from './constants'
import PlaygamaLoadingView from './PlaygamaLoadingView'

// The Playgama loader dressed for Christmas. Loading: every letter fills in as a
// glossy candy with running white stripes, the ring fills in red and green.
// Ready: the pill turns into a striped candy with a white logo, bounces once and
// a second later bursts into confetti. Same rules as the base loader: only
// transform and opacity move, and no moving box has viewport units of its own.
// The clip-path url(#...) stays inline: it must point at the page, not a stylesheet.
class XmasLoadingView extends PlaygamaLoadingView {
    protected get finaleDuration(): number {
        return LOADING_SCREEN_XMAS_BURST_DELAY
            + Math.max(LOADING_SCREEN_XMAS_BURST_DURATION, LOADING_SCREEN_XMAS_CONFETTI_DURATION)
    }

    protected renderSymbols(): string {
        const viewBox = `0 0 ${LOADING_SCREEN_PLAYGAMA_LOGO_WIDTH} ${LOADING_SCREEN_PLAYGAMA_LOGO_HEIGHT}`
        const letters = LOADING_SCREEN_PLAYGAMA_LOGO_PATHS
            .map((d, i) => `<symbol id="${LOADING_SCREEN_XMAS_LETTER_SYMBOL_ID}-${i}" viewBox="${viewBox}"><path d="${d}"/></symbol>`)
            .join('')
        const logoClip = LOADING_SCREEN_XMAS_LOGO_CLIP_PATHS.map((d) => `<path d="${d}"/>`).join('')

        return `
            ${super.renderSymbols()}
            ${letters}
            <clipPath id="${LOADING_SCREEN_XMAS_LOGO_CLIP_ID}" clipPathUnits="objectBoundingBox">${logoClip}</clipPath>
            <clipPath id="${LOADING_SCREEN_XMAS_RING_CLIP_ID}" clipPathUnits="objectBoundingBox">
                <path clip-rule="evenodd" d="${LOADING_SCREEN_XMAS_RING_CLIP_PATH}"/>
            </clipPath>
        `
    }

    protected renderLoader(): string {
        const logo = this.renderLogo()
        const letters = LOADING_SCREEN_PLAYGAMA_LOGO_PATHS
            .map((_, i) => this.renderLogo(`${LOADING_SCREEN_XMAS_LETTER_SYMBOL_ID}-${i}`))
            .join('')
        const confetti = LOADING_SCREEN_XMAS_CONFETTI
            .map(([sx, x, y]) => `<i style="--sx:${sx};--x:${x};--y:${y}"></i>`)
            .join('')

        return `
            <div class="pg-loader pg-xmas" role="progressbar" aria-label="Loading">
                <div class="pg-loader__layer pg-loader__idle">${logo}</div>
                <div class="pg-loader__fill">
                    <div class="pg-loader__fill-in">
                        <div class="pg-xmas__pad" style="clip-path:url(#${LOADING_SCREEN_XMAS_RING_CLIP_ID})"><div class="pg-xmas__pad-stripes"></div></div>
                        <div class="pg-xmas__letters">${letters}</div>
                        <div class="pg-xmas__candy" style="clip-path:url(#${LOADING_SCREEN_XMAS_LOGO_CLIP_ID})"><div class="pg-xmas__stripes"></div><div class="pg-xmas__gloss"></div></div>
                    </div>
                </div>
                <div class="pg-loader__done">
                    <div class="pg-xmas__burst">
                        <div class="pg-xmas__pad"><div class="pg-xmas__pad-stripes"></div></div>
                        <div class="pg-loader__layer">${logo}</div>
                    </div>
                </div>
                <div class="pg-xmas__confetti" aria-hidden="true">${confetti}</div>
            </div>
        `
    }

    protected renderStyles(): string {
        const done = `.pg-xmas[data-state="${STATE.DONE}"]`
        const burstDelay = `calc(var(--pg-finale) + ${LOADING_SCREEN_XMAS_BURST_DELAY}ms)`

        return `
            ${super.renderStyles()}

            /* The confetti flies out of the pill, so the pill can't clip:
               the wipe's window still clips its own contents. */
            .pg-loader.pg-xmas {
                overflow: visible;
            }

            .pg-xmas__pad,
            .pg-xmas__letters,
            .pg-xmas__candy,
            .pg-xmas__gloss,
            .pg-xmas__burst,
            .pg-xmas__confetti,
            .pg-xmas__confetti i {
                position: absolute;
                inset: 0;
            }

            .pg-xmas__letters {
                display: flex;
                align-items: center;
                justify-content: center;
            }

            .pg-xmas__letters .pg-loader__logo { position: absolute; }
            .pg-xmas__letters .pg-loader__logo:nth-child(3n + 1) { color: ${LOADING_SCREEN_XMAS_RED_COLOR}; }
            .pg-xmas__letters .pg-loader__logo:nth-child(3n + 2) { color: ${LOADING_SCREEN_XMAS_GREEN_COLOR}; }
            .pg-xmas__letters .pg-loader__logo:nth-child(3n) { color: ${LOADING_SCREEN_XMAS_SKY_COLOR}; }

            /* Firefox measures a clipped box together with what sticks out of it,
               and the clip is in fractions of that box: keep the contents in. */
            .pg-xmas__candy { overflow: hidden; }

            .pg-xmas__stripes {
                position: absolute;
                inset: 0 -30%;
                background: repeating-linear-gradient(90deg, rgb(255 255 255 / 0.9) 0 1.1%, transparent 1.1% 4%);
                transform: skewX(-25deg);
                animation: pg-xmas-stripes 1.4s linear infinite;
            }

            @keyframes pg-xmas-stripes {
                from { transform: skewX(-25deg) translateX(0); }
                to { transform: skewX(-25deg) translateX(-4%); }
            }

            /* A light band along the top of the letters and a shadow at their foot. */
            .pg-xmas__gloss {
                background: linear-gradient(180deg,
                    transparent 35.5%, rgb(255 255 255 / 0.5) 37.5%, rgb(255 255 255 / 0.5) 42%, transparent 46%,
                    transparent 52%, rgb(0 0 0 / 0.28) 64%, rgb(0 0 0 / 0.28));
            }

            /* The striped candy: the ring while loading, the whole pill when ready. */
            .pg-xmas__pad {
                overflow: hidden;
                border-radius: 1000px;
                background: ${LOADING_SCREEN_XMAS_RED_COLOR};
            }

            .pg-xmas__pad-stripes {
                position: absolute;
                inset: 0 -30%;
                background: repeating-linear-gradient(90deg, ${LOADING_SCREEN_XMAS_PINE_COLOR} 0 3%, transparent 3% 6%);
                transform: skewX(-25deg);
                animation: pg-xmas-pad 1.2s linear infinite;
            }

            @keyframes pg-xmas-pad {
                from { transform: skewX(-25deg) translateX(0); }
                to { transform: skewX(-25deg) translateX(-6%); }
            }

            .pg-xmas .pg-loader__done .pg-loader__layer { background: none; }

            /* The burst has a box of its own: on the "done" box an animation of
               opacity, even one still waiting, stops Firefox from fading it in. */
            ${done} .pg-xmas__burst {
                animation: pg-xmas-burst ${LOADING_SCREEN_XMAS_BURST_DURATION}ms ${burstDelay} cubic-bezier(0.2, 0.8, 0.3, 1) forwards;
            }

            @keyframes pg-xmas-burst {
                to { transform: scale(${LOADING_SCREEN_XMAS_BURST_SCALE}); opacity: 0; }
            }

            /* A piece is a pill-sized box that flies, with a small falling dot in it. */
            .pg-xmas__confetti { pointer-events: none; }

            .pg-xmas__confetti i {
                opacity: 0;
                color: ${LOADING_SCREEN_XMAS_RED_COLOR};
            }

            .pg-xmas__confetti i:nth-child(6n + 2) { color: ${LOADING_SCREEN_XMAS_GREEN_COLOR}; }
            .pg-xmas__confetti i:nth-child(6n + 3) { color: ${LOADING_SCREEN_XMAS_SKY_COLOR}; }
            .pg-xmas__confetti i:nth-child(6n + 4) { color: ${LOADING_SCREEN_PLAYGAMA_DONE_LOGO_COLOR}; }
            .pg-xmas__confetti i:nth-child(6n + 5) { color: ${LOADING_SCREEN_PLAYGAMA_ACCENT_COLOR}; }
            .pg-xmas__confetti i:nth-child(6n + 6) { color: ${LOADING_SCREEN_XMAS_GOLDEN_COLOR}; }

            /* A circle: the pill is 3.575 times as wide as it is tall. */
            .pg-xmas__confetti i::before {
                content: "";
                position: absolute;
                left: 49%;
                top: 43%;
                width: 2.8%;
                height: 10.01%;
                border-radius: 50%;
                background: currentColor;
            }

            .pg-xmas__confetti i:nth-child(3n)::before { width: 2%; height: 7.15%; }

            ${done} .pg-xmas__confetti i {
                animation: pg-xmas-fly ${LOADING_SCREEN_XMAS_CONFETTI_DURATION}ms ${burstDelay} cubic-bezier(0.1, 0.7, 0.2, 1) both;
            }

            ${done} .pg-xmas__confetti i::before {
                animation: pg-xmas-fall ${LOADING_SCREEN_XMAS_CONFETTI_DURATION}ms ${burstDelay} cubic-bezier(0.5, 0, 0.9, 0.6) both;
            }

            @keyframes pg-xmas-fly {
                0% { opacity: 0; transform: translate(calc(var(--sx) * 1%), 0); }
                1% { opacity: 1; }
                65% { opacity: 1; }
                100% { opacity: 0; transform: translate(calc(var(--x) * 1%), calc(var(--y) * 1%)); }
            }

            @keyframes pg-xmas-fall {
                to { transform: translateY(900%); }
            }

            @media (prefers-reduced-motion: reduce) {
                .pg-xmas__stripes,
                .pg-xmas__pad-stripes,
                ${done} .pg-xmas__burst,
                ${done} .pg-xmas__confetti i,
                ${done} .pg-xmas__confetti i::before {
                    animation: none;
                }
            }
        `
    }
}

export default XmasLoadingView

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

export const isBase64Image = function isBase64Image(str: string): boolean {
    const base64ImageRegex = /^data:image\/(png|jpeg|jpg|gif|bmp|webp|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/
    return base64ImageRegex.test(str)
}

export function deformatPrice(priceStr: string): number {
    const cleaned = priceStr
        .replace(/[^\d.,]/g, '')
        .replace(/^[.,]+|[.,]+$/g, '')

    const decimal = cleaned.match(/^(.*)[.,](\d{1,2})$/)
    if (decimal) {
        return parseFloat(`${decimal[1].replace(/[.,]/g, '')}.${decimal[2]}`)
    }

    return parseInt(cleaned.replace(/[.,]/g, ''), 10)
}

// Fast non-cryptographic 32-bit FNV-1a hash, returned as a hex string
/* eslint-disable no-bitwise */
export function hashString(value: string): string {
    let hash = 0x811c9dc5

    for (let i = 0; i < value.length; i++) {
        hash ^= value.charCodeAt(i)
        hash = Math.imul(hash, 0x01000193)
    }

    return (hash >>> 0).toString(16).padStart(8, '0')
}
/* eslint-enable no-bitwise */

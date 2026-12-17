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

export const GUEST_ID_STORAGE_KEY = 'bridge-player-guest-id'

// Key used by SDK v1 (main). Read once on upgrade so existing guest players keep
// their stable identity, then re-persisted under GUEST_ID_STORAGE_KEY.
export const LEGACY_GUEST_ID_STORAGE_KEY = 'bridge_player_guest_id'

// Re-read the signed platform profile this long before its token expires. Must stay below
// the Playgama SDK's own cache margin (30s), otherwise the SDK returns the cached, expiring token.
export const PLAYER_TOKEN_REFRESH_MARGIN_MS = 10_000

// Delay before another attempt when a re-read did not bring a fresh token.
export const PLAYER_TOKEN_REFRESH_RETRY_MS = 30_000

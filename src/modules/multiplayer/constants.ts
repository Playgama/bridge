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

import { PLATFORM_ID, type PlatformId } from '../platform/constants'
import { ERROR_CODE, type ErrorCode } from '../../constants/errors'

// Message addressing: a player id (or a list of ids), the room host, all players
// or everyone except the sender.
export const MULTIPLAYER_TARGET = {
    ALL: 'all',
    OTHERS: 'others',
    HOST: 'host',
} as const
export type MultiplayerTarget = typeof MULTIPLAYER_TARGET[keyof typeof MULTIPLAYER_TARGET]

// Multiplayer kind, picked per room.
// RELAY: the host player runs the game, the server relays messages.
export const MULTIPLAYER_TYPE = {
    RELAY: 'relay',
    DEDICATED: 'dedicated',
} as const
export type MultiplayerType = typeof MULTIPLAYER_TYPE[keyof typeof MULTIPLAYER_TYPE]

export const MULTIPLAYER_STATE = {
    DISCONNECTED: 'disconnected',
    CONNECTING: 'connecting',
    CONNECTED: 'connected',
    // The connection dropped, the player keeps the seat while the SDK reconnects.
    RECONNECTING: 'reconnecting',
} as const
export type MultiplayerState = typeof MULTIPLAYER_STATE[keyof typeof MULTIPLAYER_STATE]

export const ROOM_LEAVE_REASON = {
    // leaveRoom() was called.
    LEFT: 'left',
    // The connection could not be restored while the server kept the seat.
    CONNECTION_LOST: 'connection_lost',
    // The server closed the room.
    ROOM_CLOSED: 'room_closed',
} as const
export type RoomLeaveReason = typeof ROOM_LEAVE_REASON[keyof typeof ROOM_LEAVE_REASON]

// Platforms whose sandbox blocks the connection to the multiplayer servers: any
// external call on YouTube, a direct WebSocket (without URL mapping) on Discord.
export const MULTIPLAYER_UNSUPPORTED_PLATFORMS: readonly PlatformId[] = [
    PLATFORM_ID.YOUTUBE,
    PLATFORM_ID.DISCORD,
]

export const MULTIPLAYER_DEFAULTS = {
    TYPE: MULTIPLAYER_TYPE.RELAY,
    // Multiplayer API root; multiplayer.apiBase in the config overrides it (e.g. for staging).
    API_BASE: 'https://playgama.com/api/bridge/v1/relay',
    MAX_PLAYERS: 4,
    ROOM_LIST_LIMIT: 50,
    // Time to learn the room host after entering: the server picks it from the
    // players whose SDK has registered for the host role.
    HOST_TIMEOUT: 5000,
    // Messages over the send rate wait in order and are retried after this delay.
    SEND_RETRY_DELAY: 20,
    MAX_QUEUED_MESSAGES: 1000,
} as const

export const MAX_PLAYER_NAME_LENGTH = 32

// The server assigns the host only among players that sync a world snapshot,
// so every player syncs an empty one: the host role is all the game needs.
export const HOST_SYNC = {
    UPDATES_PER_SECOND: 1,
} as const

// Backend error codes -> bridge errors.
export const BACKEND_ERRORS: Readonly<Record<string, ErrorCode>> = {
    ROOM_NOT_FOUND: ERROR_CODE.MULTIPLAYER_ROOM_NOT_FOUND,
    // The room closed while the player was entering it.
    ROOM_ENDED: ERROR_CODE.MULTIPLAYER_ROOM_NOT_FOUND,
    ROOM_FULL: ERROR_CODE.MULTIPLAYER_ROOM_FULL,
    JOIN_CLOSED: ERROR_CODE.MULTIPLAYER_ROOM_CLOSED,
    // Arguments the server refused: the game has to fix the call.
    INVALID_REQUEST: ERROR_CODE.MULTIPLAYER_INVALID_REQUEST,
    PAYLOAD_TOO_LARGE: ERROR_CODE.MULTIPLAYER_INVALID_REQUEST,
}

// Transport errors after which the room is gone, not only the connection.
export const ROOM_ENDED_ERRORS: readonly string[] = ['ROOM_ENDED']

// Transport error when the page was frozen (a background tab, a sleeping device) longer
// than the server keeps the seat: the room is left without trying to return.
export const SEAT_EXPIRED_ERROR = 'SEAT_EXPIRED'

// Repeated joinRoom() to the same room after one of these errors gets the same error
// without a request until the delay passes; the delay doubles with each failure in a row.
export const JOIN_RETRY = {
    ERRORS: [
        ERROR_CODE.MULTIPLAYER_ROOM_NOT_FOUND,
        ERROR_CODE.MULTIPLAYER_ROOM_FULL,
        ERROR_CODE.MULTIPLAYER_ROOM_CLOSED,
    ] as readonly ErrorCode[],
    BASE_DELAY: 1000,
    MAX_DELAY: 30000,
} as const

// Transport refusal of a frame over the send rate: the frame can be sent again later.
export const RATE_LIMITED_ERROR = 'RATE_LIMITED'

// Transport connection states.
export const CONNECTION_STATE = {
    CONNECTED: 'connected',
    RECONNECTING: 'reconnecting',
    DISCONNECTED: 'disconnected',
} as const

// Internal analytics events.
export const MULTIPLAYER_ANALYTICS_EVENT = {
    ROOM_ENTER_COMPLETED: 'multiplayer_room_enter_completed',
    ROOM_ENTER_FAILED: 'multiplayer_room_enter_failed',
    ROOM_LEFT: 'multiplayer_room_left',
} as const

// Analytics-only leave reasons: the page was closed while in a room; the page was frozen
// longer than the server keeps the seat (the game gets connection_lost).
export const PAGE_CLOSED_LEAVE_REASON = 'page_closed'
export const SEAT_EXPIRED_LEAVE_REASON = 'seat_expired'

// Analytics error of a failed reconnect when the transport gave no error code.
export const RECONNECT_FAILED_ERROR = 'CONNECTION_LOST'

// How the player entered the room.
export const ROOM_ENTER_METHOD = {
    CREATE: 'create',
    JOIN: 'join',
    JOIN_OR_CREATE: 'join_or_create',
    // The connection dropped and was restored by the SDK.
    RECONNECT: 'reconnect',
} as const
export type RoomEnterMethod = typeof ROOM_ENTER_METHOD[keyof typeof ROOM_ENTER_METHOD]

// Invite code: 8 chars, the first one is the prefix of the room's region.
export const INVITE_CODE_PATTERN = /^[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{8}$/
// Query param of the game URL with the room code of an invite link, see launchRoomId.
export const LAUNCH_ROOM_QUERY_PARAM = 'multiplayer_room'
export const ROOM_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

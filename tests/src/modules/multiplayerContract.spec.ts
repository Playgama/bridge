import { expect, test } from 'vitest'
import fixture from '../../fixtures/unified-multiplayer.json'

test('keeps group filters, QA scope and admission profiles consistent', () => {
    const { multiplayer, session, joinOrCreate, cancel, access, welcomeProfile, classicProfile } = fixture
    expect(multiplayer).toMatchObject({ type: 'dedicated', configVersion: 2 })
    expect(multiplayer.groups).toEqual([{
        key: 'casual', filter: joinOrCreate.filter, maxPlayers: 8, minRooms: 0, maxRooms: 2,
        properties: { map: 2 }, syncMode: 'raw',
    }])
    expect(joinOrCreate).toEqual({ filter: { difficulty: 'normal' }, player: { name: 'Player' } })
    expect(session).toEqual({ hosting: multiplayer.type })
    expect(access).toEqual({ channel: 'qa', enableEpoch: 2, policyRevision: 'v2:2', regions: ['eu'] })
    expect(cancel).toEqual({ targetIdempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/) })
    expect(welcomeProfile).toMatchObject({
        v: 1, hosting: session.hosting, role: 'player', syncMode: multiplayer.groups[0].syncMode,
        bytes: true, bytesRevision: '1', limits: { syncHz: 100 },
    })
    expect(classicProfile).toMatchObject({
        v: 1, hosting: 'relay', role: 'player', bytes: false, bytesRevision: '1', limits: { syncHz: 10 },
    })
    expect(classicProfile).not.toHaveProperty('syncMode')
})

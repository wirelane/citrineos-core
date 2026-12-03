// SPDX-FileCopyrightText: 2026 Wirelane GmbH
//
// SPDX-License-Identifier: Apache-2.0
import { DEFAULT_TENANT_ID } from '@citrineos/base';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TransactionEndpoint } from '@modules/wirelane-integration/transaction-endpoint.js';
import { WIRELANE_ENDPOINT_PREFIX } from '@modules/wirelane-integration/wirelane-api.js';
import { createTestContainer, getTestInstance } from '@test/test-container.js';
import { mountEndpoint, type MountedEndpoint } from '@test/providers/endpoint-harness.js';

const URL = '/wirelane/transactions/transaction';

describe('TransactionEndpoint', () => {
  const { container } = createTestContainer();
  let readTransactionByStationIdAndTransactionId: ReturnType<typeof vi.fn>;
  let readAllByStationIdAndTransactionId: ReturnType<typeof vi.fn>;
  let readConnectorsByStationId: ReturnType<typeof vi.fn>;

  // Connectors of the station as the repository reads them, each with its EVSE.
  const stationConnectors = [
    { id: 40, evseId: 31, evseTypeConnectorId: 1, evse: { id: 31, evseTypeId: 2 } },
    { id: 41, evseId: 32, evseTypeConnectorId: 1, evse: { id: 32, evseTypeId: 3 } },
    { id: 42, evseId: 32, evseTypeConnectorId: 4, evse: { id: 32, evseTypeId: 3 } },
  ];

  beforeEach(() => {
    readConnectorsByStationId = vi.fn().mockResolvedValue(stationConnectors);
    readTransactionByStationIdAndTransactionId = vi.fn();
    readAllByStationIdAndTransactionId = vi.fn();
  });

  const mount = (): Promise<MountedEndpoint> => {
    const endpoint = getTestInstance(container, TransactionEndpoint, {
      transactionRepository: { readTransactionByStationIdAndTransactionId } as any,
      transactionEventRepository: { readAllByStationIdAndTransactionId } as any,
      connectorRepository: { readConnectorsByStationId } as any,
    });
    return mountEndpoint(endpoint, TransactionEndpoint.route, WIRELANE_ENDPOINT_PREFIX);
  };

  it('answers the events as TransactionEventRequests, ascending by seqNo', async () => {
    readTransactionByStationIdAndTransactionId.mockResolvedValue({
      id: 17,
      transactionId: 'tx-42',
      isActive: false,
      evseId: 32,
      connectorId: 42,
    });
    readAllByStationIdAndTransactionId.mockResolvedValue([
      {
        id: 103,
        tenantId: 7,
        ocppConnectionName: 'CS001',
        transactionDatabaseId: 17,
        eventType: 'Ended',
        timestamp: '2026-01-01T11:00:00.000Z',
        triggerReason: 'StopAuthorized',
        seqNo: 10,
        offline: false,
        transactionInfo: { transactionId: 'tx-42', stoppedReason: 'Local', remoteStartId: 815 },
        idTokenValue: 'AABBCCDD',
        idTokenType: 'ISO14443',
        meterValue: [
          {
            id: 902,
            transactionEventId: 103,
            timestamp: '2026-01-01T11:00:00.000Z',
            sampledValue: [
              {
                value: 1500.5,
                context: 'Transaction.End',
                measurand: 'Energy.Active.Import.Register',
                location: 'Outlet',
                unitOfMeasure: { unit: 'Wh', multiplier: 0 },
                signedMeterValue: {
                  signedMeterData: 'c2lnbmVk',
                  signingMethod: 'ECDSA-secp256r1-SHA256',
                  encodingMethod: 'OCMF',
                  publicKey: 'cHVibGlj',
                },
              },
              { value: 16, context: 'Transaction.End', measurand: 'Current.Import', phase: 'L1' },
            ],
          },
        ],
      },
      {
        id: 101,
        tenantId: 7,
        ocppConnectionName: 'CS001',
        transactionDatabaseId: 17,
        eventType: 'Started',
        timestamp: '2026-01-01T10:00:00.000Z',
        triggerReason: 'CablePluggedIn',
        seqNo: 0,
        evseId: 55,
        evse: { databaseId: 55, id: 2, connectorId: 1 },
        idTokenValue: null,
        idTokenType: null,
      },
      {
        id: 102,
        tenantId: 7,
        ocppConnectionName: 'CS001',
        transactionDatabaseId: 17,
        eventType: 'Updated',
        timestamp: '2026-01-01T10:30:00.000Z',
        triggerReason: 'MeterValuePeriodic',
        seqNo: 2,
        transactionInfo: { transactionId: 'tx-42', chargingState: 'Charging' },
        evse: { databaseId: 56, id: 2, connectorId: null },
      },
    ]);
    const mounted = await mount();

    const response = await mounted.server.inject({
      method: 'GET',
      url: `${URL}?ocppConnectionName=CS001&transactionId=tx-42&tenantId=7`,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      transactionId: 'tx-42',
      isActive: false,
      evse: { id: 3, connectorId: 4 },
      events: [
        {
          eventType: 'Started',
          timestamp: '2026-01-01T10:00:00.000Z',
          triggerReason: 'CablePluggedIn',
          seqNo: 0,
          transactionInfo: { transactionId: 'tx-42' },
          evse: { id: 2, connectorId: 1 },
        },
        {
          eventType: 'Updated',
          timestamp: '2026-01-01T10:30:00.000Z',
          triggerReason: 'MeterValuePeriodic',
          seqNo: 2,
          transactionInfo: { transactionId: 'tx-42', chargingState: 'Charging' },
          evse: { id: 2 },
        },
        {
          eventType: 'Ended',
          timestamp: '2026-01-01T11:00:00.000Z',
          triggerReason: 'StopAuthorized',
          seqNo: 10,
          transactionInfo: { transactionId: 'tx-42', stoppedReason: 'Local', remoteStartId: 815 },
          idToken: { idToken: 'AABBCCDD', type: 'ISO14443' },
          meterValue: [
            {
              timestamp: '2026-01-01T11:00:00.000Z',
              sampledValue: [
                {
                  value: 1500.5,
                  context: 'Transaction.End',
                  measurand: 'Energy.Active.Import.Register',
                  location: 'Outlet',
                  unitOfMeasure: { unit: 'Wh', multiplier: 0 },
                  signedMeterValue: {
                    signedMeterData: 'c2lnbmVk',
                    signingMethod: 'ECDSA-secp256r1-SHA256',
                    encodingMethod: 'OCMF',
                    publicKey: 'cHVibGlj',
                  },
                },
                {
                  value: 16,
                  context: 'Transaction.End',
                  measurand: 'Current.Import',
                  phase: 'L1',
                },
              ],
            },
          ],
        },
      ],
    });
    expect(readTransactionByStationIdAndTransactionId).toHaveBeenCalledWith(7, 'CS001', 'tx-42');
    expect(readAllByStationIdAndTransactionId).toHaveBeenCalledWith(7, 'CS001', 'tx-42');
    expect(readConnectorsByStationId).toHaveBeenCalledWith(7, 'CS001');
  });

  it("answers the EVSE without connectorId when the transaction's connector is unknown", async () => {
    readTransactionByStationIdAndTransactionId.mockResolvedValue({
      transactionId: 'tx-42',
      isActive: true,
      evseId: 31,
    });
    readAllByStationIdAndTransactionId.mockResolvedValue([]);
    const mounted = await mount();

    const response = await mounted.server.inject({
      method: 'GET',
      url: `${URL}?ocppConnectionName=CS001&transactionId=tx-42`,
    });

    expect(response.json()).toEqual({
      transactionId: 'tx-42',
      isActive: true,
      evse: { id: 2 },
      events: [],
    });
  });

  it("answers the EVSE without connectorId when the transaction's connector is not the station's", async () => {
    readTransactionByStationIdAndTransactionId.mockResolvedValue({
      transactionId: 'tx-42',
      isActive: true,
      evseId: 31,
      connectorId: 98,
    });
    readAllByStationIdAndTransactionId.mockResolvedValue([]);
    const mounted = await mount();

    const response = await mounted.server.inject({
      method: 'GET',
      url: `${URL}?ocppConnectionName=CS001&transactionId=tx-42`,
    });

    expect(response.json()).toEqual({
      transactionId: 'tx-42',
      isActive: true,
      evse: { id: 2 },
      events: [],
    });
  });

  it('omits the EVSE when no connector of the station belongs to it', async () => {
    readTransactionByStationIdAndTransactionId.mockResolvedValue({
      transactionId: 'tx-42',
      isActive: true,
      evseId: 99,
      connectorId: 98,
    });
    readAllByStationIdAndTransactionId.mockResolvedValue([]);
    const mounted = await mount();

    const response = await mounted.server.inject({
      method: 'GET',
      url: `${URL}?ocppConnectionName=CS001&transactionId=tx-42`,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ transactionId: 'tx-42', isActive: true, events: [] });
  });

  it('answers an active transaction without EVSE and stored events', async () => {
    readTransactionByStationIdAndTransactionId.mockResolvedValue({
      transactionId: 'tx-42',
      isActive: true,
    });
    readAllByStationIdAndTransactionId.mockResolvedValue([]);
    const mounted = await mount();

    const response = await mounted.server.inject({
      method: 'GET',
      url: `${URL}?ocppConnectionName=CS001&transactionId=tx-42`,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ transactionId: 'tx-42', isActive: true, events: [] });
    expect(readTransactionByStationIdAndTransactionId).toHaveBeenCalledWith(
      DEFAULT_TENANT_ID,
      'CS001',
      'tx-42',
    );
    expect(readConnectorsByStationId).not.toHaveBeenCalled();
  });

  it('answers 404 without an error log when the station has no such transaction', async () => {
    readTransactionByStationIdAndTransactionId.mockResolvedValue(undefined);
    const mounted = await mount();

    const response = await mounted.server.inject({
      method: 'GET',
      url: `${URL}?ocppConnectionName=CS001&transactionId=tx-42`,
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ message: 'No transaction tx-42 on station CS001' });
    expect(readAllByStationIdAndTransactionId).not.toHaveBeenCalled();
    expect(mounted.loggedErrors).toEqual([]);
  });

  it.each([
    ['the station', '?transactionId=tx-42'],
    ['the transaction', '?ocppConnectionName=CS001'],
  ])('rejects a request without %s', async (_missing, query) => {
    const mounted = await mount();

    const response = await mounted.server.inject({ method: 'GET', url: `${URL}${query}` });

    expect(response.statusCode).toBe(400);
    expect(readTransactionByStationIdAndTransactionId).not.toHaveBeenCalled();
  });
});

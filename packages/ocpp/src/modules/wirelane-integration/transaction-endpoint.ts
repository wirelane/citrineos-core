// SPDX-FileCopyrightText: 2026 Wirelane GmbH
//
// SPDX-License-Identifier: Apache-2.0
import {
  AbstractEndpoint,
  type AbstractEndpointDependencies,
  DEFAULT_TENANT_ID,
  type ICommandEndpointMetadata,
  QuerySchema,
} from '@citrineos/base';
import {
  HttpMethod,
  type OCPP2_0_1,
  type TransactionDto,
  type TransactionEventDto,
} from '@citrineos/types';
import {
  type IConnectorRepository,
  type ITransactionEventRepository,
  type ITransactionRepository,
  OCPP2_0_1_Mapper,
} from '@citrineos/dal';
import type { FastifyReply, FastifyRequest } from 'fastify';

export interface TransactionQuerystring {
  ocppConnectionName: string;
  transactionId: string;
  tenantId: number;
}

export const TransactionQuerySchema = QuerySchema('WirelaneTransactionQuerySchema', [
  { key: 'ocppConnectionName', type: 'string', required: true },
  { key: 'transactionId', type: 'string', required: true },
  { key: 'tenantId', type: 'integer', required: true, defaultValue: String(DEFAULT_TENANT_ID) },
]);

/** A stored TransactionEvent in the shape of an OCPP 2.0.1 TransactionEventRequest. */
export interface TransactionEventEntry {
  eventType: string;
  timestamp: string;
  triggerReason: string;
  seqNo: number;
  transactionInfo: { transactionId: string; [key: string]: unknown };
  evse?: { id: number; connectorId?: number };
  idToken?: { idToken: string; type: string };
  meterValue?: OCPP2_0_1.MeterValueType[];
}

export interface TransactionEvse {
  id: number;
  connectorId?: number;
}

export interface TransactionResponse {
  transactionId: string;
  isActive: boolean;
  /** OCPP numbers of the transaction's EVSE and connector, when they can be resolved. */
  evse?: TransactionEvse;
  events: TransactionEventEntry[];
}

type TransactionRoute = { Querystring: TransactionQuerystring };

/**
 * A transaction with its stored TransactionEvents, ascending by `seqNo`, for ocpp-adapter's
 * reconciliation. Each event has the shape of an OCPP 2.0.1 TransactionEventRequest, built from
 * what CitrineOS stored of it. Answers 404 when the station has no such transaction.
 *
 * `isActive: false` does not imply a stored `Ended` event: when another transaction starts on
 * the same EVSE, upstream sets the older one inactive without storing an event, and answers its
 * later Updated and Ended events without storing them. `events` then end with Started or Updated.
 */
export class TransactionEndpoint extends AbstractEndpoint<TransactionRoute> {
  static readonly route: ICommandEndpointMetadata = {
    method: HttpMethod.Get,
    path: '/transactions/transaction',
    querySchema: TransactionQuerySchema,
    responseSchema: {
      type: 'object',
      properties: {
        transactionId: { type: 'string' },
        isActive: { type: 'boolean' },
        evse: {
          type: 'object',
          properties: { id: { type: 'integer' }, connectorId: { type: 'integer' } },
          required: ['id'],
        },
        events: { type: 'array', items: { type: 'object', additionalProperties: true } },
      },
      required: ['transactionId', 'isActive', 'events'],
    },
  };

  private readonly _transactionRepository: ITransactionRepository;
  private readonly _transactionEventRepository: ITransactionEventRepository;
  private readonly _connectorRepository: IConnectorRepository;

  constructor({
    logger,
    transactionRepository,
    transactionEventRepository,
    connectorRepository,
  }: AbstractEndpointDependencies & {
    transactionRepository: ITransactionRepository;
    transactionEventRepository: ITransactionEventRepository;
    connectorRepository: IConnectorRepository;
  }) {
    super(logger);
    this._transactionRepository = transactionRepository;
    this._transactionEventRepository = transactionEventRepository;
    this._connectorRepository = connectorRepository;
  }

  async handle(
    request: FastifyRequest<TransactionRoute>,
    reply: FastifyReply,
  ): Promise<TransactionResponse | { message: string }> {
    const { tenantId, ocppConnectionName, transactionId } = request.query;
    const transaction =
      await this._transactionRepository.readTransactionByStationIdAndTransactionId(
        tenantId,
        ocppConnectionName,
        transactionId,
      );
    if (!transaction) {
      // Answered directly: a thrown error is logged as ERROR, and an unknown transaction is normal.
      reply.code(404);
      return {
        message: `No transaction ${transactionId} on station ${ocppConnectionName}`,
      };
    }
    const events = await this._transactionEventRepository.readAllByStationIdAndTransactionId(
      tenantId,
      ocppConnectionName,
      transactionId,
    );
    const evse = await this._resolveEvse(tenantId, ocppConnectionName, transaction);
    return {
      transactionId: transaction.transactionId,
      isActive: transaction.isActive,
      ...(evse ? { evse } : {}),
      events: [...events]
        .sort((first, second) => first.seqNo - second.seqNo)
        .map((event) => toTransactionEventEntry(transaction, event)),
    };
  }

  /**
   * The transaction row references its EVSE and connector by database id. The station's
   * connectors, read with their EVSEs, translate those into the OCPP numbers. An EVSE without a
   * connector row cannot be translated this way.
   */
  private async _resolveEvse(
    tenantId: number,
    ocppConnectionName: string,
    transaction: TransactionDto,
  ): Promise<TransactionEvse | undefined> {
    if (transaction.connectorId == null && transaction.evseId == null) {
      return undefined;
    }
    const connectors = await this._connectorRepository.readConnectorsByStationId(
      tenantId,
      ocppConnectionName,
    );
    const connector =
      transaction.connectorId == null
        ? undefined
        : connectors.find((candidate) => candidate.id === transaction.connectorId);
    const evseTypeId: unknown = (
      connector ?? connectors.find((candidate) => candidate.evseId === transaction.evseId)
    )?.evse?.evseTypeId;
    if (typeof evseTypeId !== 'number') {
      return undefined;
    }
    const evse: TransactionEvse = { id: evseTypeId };
    if (connector?.evseTypeConnectorId != null) {
      evse.connectorId = connector.evseTypeConnectorId;
    }
    return evse;
  }
}

function toTransactionEventEntry(
  transaction: TransactionDto,
  event: TransactionEventDto,
): TransactionEventEntry {
  const entry: TransactionEventEntry = {
    eventType: event.eventType,
    timestamp: event.timestamp,
    triggerReason: event.triggerReason,
    seqNo: event.seqNo,
    // Stored as the station sent it, so stoppedReason and remoteStartId are those of this event.
    transactionInfo: { ...event.transactionInfo, transactionId: transaction.transactionId },
  };
  if (event.evse) {
    entry.evse = { id: event.evse.id };
    if (event.evse.connectorId != null) {
      entry.evse.connectorId = event.evse.connectorId;
    }
  }
  if (event.idTokenValue && event.idTokenType) {
    entry.idToken = { idToken: event.idTokenValue, type: event.idTokenType };
  }
  if (event.meterValue?.length) {
    entry.meterValue = event.meterValue.map((meterValue) =>
      OCPP2_0_1_Mapper.MeterValueMapper.toMeterValueType(meterValue),
    );
  }
  return entry;
}

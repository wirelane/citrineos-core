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

export interface TransactionResponse {
  transactionId: string;
  isActive: boolean;
  events: TransactionEventEntry[];
}

type TransactionRoute = { Querystring: TransactionQuerystring };

/**
 * A transaction with its stored TransactionEvents, ascending by `seqNo`, for ocpp-adapter's
 * reconciliation. Each event has the shape of an OCPP 2.0.1 TransactionEventRequest, built from
 * what CitrineOS stored of it. Answers 404 when the station has no such transaction.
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
        events: { type: 'array', items: { type: 'object', additionalProperties: true } },
      },
      required: ['transactionId', 'isActive', 'events'],
    },
  };

  private readonly _transactionRepository: ITransactionRepository;
  private readonly _transactionEventRepository: ITransactionEventRepository;

  constructor({
    logger,
    transactionRepository,
    transactionEventRepository,
  }: AbstractEndpointDependencies & {
    transactionRepository: ITransactionRepository;
    transactionEventRepository: ITransactionEventRepository;
  }) {
    super(logger);
    this._transactionRepository = transactionRepository;
    this._transactionEventRepository = transactionEventRepository;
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
    return {
      transactionId: transaction.transactionId,
      isActive: transaction.isActive,
      events: [...events]
        .sort((first, second) => first.seqNo - second.seqNo)
        .map((event) => toTransactionEventEntry(transaction, event)),
    };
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

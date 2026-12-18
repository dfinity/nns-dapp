import { AcceptedCallError } from "$lib/types/api.errors";
import { LedgerErrorKey, LedgerReadStateError } from "$lib/types/ledger.errors";

import {
  AccountNotFoundError,
  HardwareWalletAttachError,
  SubAccountLimitExceededError,
} from "$lib/canisters/nns-dapp/nns-dapp.errors";
import { ApiErrorKey } from "$lib/types/api.errors";
import { NotEnoughAmountError } from "$lib/types/common.errors";
import {
  errorToString,
  isCanisterOutOfCyclesError,
  isMethodNotFoundError,
  isMethodNotSupportedError,
  isPayloadSizeError,
  isUnknownOutcomeError,
  toToastError,
} from "$lib/utils/error.utils";
import en from "$tests/mocks/i18n.mock";
import { UnsupportedMethodError } from "@icp-sdk/canisters/sns";
import {
  AgentError,
  CborDecodeErrorCode,
  CertificateVerificationErrorCode,
  CertifiedRejectErrorCode,
  ErrorKindEnum,
  Expiry,
  HttpErrorCode,
  HttpFetchErrorCode,
  IngressExpiryInvalidErrorCode,
  InputError,
  InvalidReadStateRequestErrorCode,
  ProtocolError,
  RejectError,
  ReplicaRejectCode,
  requestIdOf,
  RequestStatusDoneNoReplyErrorCode,
  TimeoutWaitingForResponseErrorCode,
  TransportError,
  TrustError,
  UncertifiedRejectErrorCode,
  UnknownError,
} from "@icp-sdk/core/agent";

class TestError extends Error {
  constructor(msg: string) {
    super(msg);
  }
}

describe("error-utils", () => {
  describe("to string", () => {
    it("should parse error", () => {
      expect(errorToString("test")).toEqual("test");

      const error = new Error("test");
      expect(errorToString(error)).toEqual("test");

      const error2 = new TestError("test");
      expect(errorToString(error2)).toEqual("test");
    });

    it("should not parse error", () => {
      expect(errorToString(undefined)).toBeUndefined();
    });

    it("should translate error", () => {
      expect(
        errorToString(new ApiErrorKey("error__sns.undefined_project"))
      ).toEqual(en.error__sns.undefined_project);
    });

    it("should not translate the message of an error that carries free text", () => {
      expect(errorToString(new Error("core.close"))).toEqual("core.close");
      expect(errorToString(new Error("error__sns.undefined_project"))).toEqual(
        "error__sns.undefined_project"
      );
      expect(
        errorToString(new TestError("accounts.transaction_success"))
      ).toEqual("accounts.transaction_success");
      expect(errorToString(new Error("constructor"))).toEqual("constructor");
    });
  });

  describe("to toast", () => {
    it("should use fallback message", () => {
      expect(
        toToastError({
          fallbackErrorLabelKey: "test.test",
          err: undefined,
        })
      ).toEqual({ labelKey: "test.test", renderAsHtml: false });

      const err = new HardwareWalletAttachError("test");

      expect(
        toToastError({
          fallbackErrorLabelKey: "test.test",
          err,
        })
      ).toEqual({ labelKey: "test.test", err, renderAsHtml: false });

      expect(
        toToastError({
          fallbackErrorLabelKey: "test.test",
          err,
        })
      ).toEqual({ labelKey: "test.test", err, renderAsHtml: false });
    });

    it("should use error message key", () => {
      const err = new HardwareWalletAttachError("error.rename_subaccount");

      expect(
        toToastError({
          fallbackErrorLabelKey: "test.test",
          err,
        })
      ).toEqual({ labelKey: "error.rename_subaccount", renderAsHtml: false });
    });

    it("should use the error message key of an allowed error class", () => {
      const err = new ApiErrorKey("error__sns.undefined_project");

      expect(
        toToastError({
          fallbackErrorLabelKey: "test.test",
          err,
        })
      ).toEqual({
        labelKey: "error__sns.undefined_project",
        renderAsHtml: false,
      });
    });

    it("should use the error message key of every allowed error family", () => {
      for (const err of [
        new AccountNotFoundError("error.account_not_found"),
        new SubAccountLimitExceededError("error__account.create_subaccount"),
        new NotEnoughAmountError("error.insufficient_funds"),
      ]) {
        expect(
          toToastError({
            fallbackErrorLabelKey: "test.test",
            err,
          })
        ).toEqual({ labelKey: err.message, renderAsHtml: false });
      }
    });

    it("should not use the message of an error that carries free text as a key", () => {
      // An index or ledger canister the user imported chooses this message.
      for (const message of [
        "core.close",
        "accounts.transaction_success",
        "error.transaction_error",
      ]) {
        const err = new Error(message);

        expect(
          toToastError({
            fallbackErrorLabelKey: "error.transaction_data",
            err,
          })
        ).toEqual({
          labelKey: "error.transaction_data",
          err,
          renderAsHtml: false,
        });
      }
    });

    it("should not use a prototype chain key of the catalog", () => {
      const err = new Error("constructor");

      expect(
        toToastError({
          fallbackErrorLabelKey: "error.transaction_data",
          err,
        })
      ).toEqual({
        labelKey: "error.transaction_data",
        err,
        renderAsHtml: false,
      });
    });

    it("should pass on renderAsHtml", () => {
      const err = new LedgerErrorKey({
        message: "error__ledger.app_version_not_supported",
        renderAsHtml: true,
      });

      expect(
        toToastError({
          fallbackErrorLabelKey: "test.test",
          err,
        })
      ).toEqual({
        labelKey: "error__ledger.app_version_not_supported",
        renderAsHtml: true,
      });
    });
  });

  describe("isPayloadSizeError", () => {
    it("returns true for payload size error", () => {
      const message = `Call failed:
       Canister: rrkah-fqaaa-aaaaa-aaaaq-cai
       Method: list_proposals (query)
       "Status": "rejected"
       "Code": "CanisterError"
       "Message": "IC0504: Canister rrkah-fqaaa-aaaaa-aaaaq-cai violated contract: ic0.msg_reply_data_append: application payload size (3824349) cannot be larger than 3145728"`;
      const err = new Error(message);
      expect(isPayloadSizeError(err)).toBe(true);
    });

    it("returns false for other errors and non errors", () => {
      expect(isPayloadSizeError(new Error("test"))).toBe(false);
      expect(isPayloadSizeError(undefined)).toBe(false);
      expect(isPayloadSizeError({})).toBe(false);
    });
  });

  describe("isMethodNotSupportedError", () => {
    it("returns true for method is not supported", () => {
      const err = new UnsupportedMethodError("get_auto_finalization_status");
      expect(isMethodNotSupportedError(err)).toBe(true);
    });

    it("returns false for other errors and non errors", () => {
      expect(isMethodNotSupportedError(new Error("another error"))).toBe(false);
      expect(isMethodNotSupportedError(undefined)).toBe(false);
      expect(isMethodNotSupportedError({})).toBe(false);
    });
  });

  describe("isUnknownOutcomeError", () => {
    const httpError = (status: number) =>
      ProtocolError.fromCode(new HttpErrorCode(status, "status", [], "body"));

    it("should return true if the agent has no definite answer", () => {
      expect(
        isUnknownOutcomeError(
          TransportError.fromCode(new HttpFetchErrorCode(new Error("fetch")))
        )
      ).toBe(true);
      expect(
        isUnknownOutcomeError(
          ProtocolError.fromCode(
            new TimeoutWaitingForResponseErrorCode("timeout")
          )
        )
      ).toBe(true);
      expect(
        isUnknownOutcomeError(
          TrustError.fromCode(new CertificateVerificationErrorCode("invalid"))
        )
      ).toBe(true);
      expect(
        isUnknownOutcomeError(
          UnknownError.fromCode(
            new RequestStatusDoneNoReplyErrorCode(requestIdOf({}))
          )
        )
      ).toBe(true);
    });

    it("should return true for an HTTP error", () => {
      expect(isUnknownOutcomeError(httpError(429))).toBe(true);
      expect(isUnknownOutcomeError(httpError(503))).toBe(true);
    });

    it("should return false for a reject", () => {
      expect(
        isUnknownOutcomeError(
          RejectError.fromCode(
            new CertifiedRejectErrorCode(
              requestIdOf({}),
              ReplicaRejectCode.CanisterError,
              "There was an error",
              "IC0503"
            )
          )
        )
      ).toBe(false);
    });

    it("should return false for invalid agent options", () => {
      expect(
        isUnknownOutcomeError(
          InputError.fromCode(new IngressExpiryInvalidErrorCode("expiry", 5))
        )
      ).toBe(false);
    });

    it("should return true for an expiry error from a request", () => {
      const code = new IngressExpiryInvalidErrorCode("expiry", 5);
      code.requestContext = {
        requestId: requestIdOf({}),
        senderPubKey: new Uint8Array(),
        senderSignature: new Uint8Array(),
        ingressExpiry: Expiry.fromDeltaInMilliseconds(60_000),
      };

      expect(isUnknownOutcomeError(InputError.fromCode(code))).toBe(true);
    });

    it("should return true for an error after the IC accepted the call", () => {
      expect(
        isUnknownOutcomeError(new AcceptedCallError(new Error("decode")))
      ).toBe(true);
    });

    it("should return true for a device error on a read state request", () => {
      expect(isUnknownOutcomeError(new LedgerReadStateError())).toBe(true);
    });

    it("should return false for a device error on a call", () => {
      expect(
        isUnknownOutcomeError(
          new LedgerErrorKey({
            message: "error__ledger.user_rejected_transaction",
          })
        )
      ).toBe(false);
    });

    it("should return true for an invalid read state request", () => {
      expect(
        isUnknownOutcomeError(
          InputError.fromCode(new InvalidReadStateRequestErrorCode({}))
        )
      ).toBe(true);
    });

    it("should return true if the agent cannot decode a response", () => {
      expect(
        isUnknownOutcomeError(
          InputError.fromCode(
            new CborDecodeErrorCode(new Error("cbor"), new Uint8Array([0xff]))
          )
        )
      ).toBe(true);
    });

    it("should return false for an error outside the agent", () => {
      expect(isUnknownOutcomeError(new Error("test"))).toBe(false);
      expect(isUnknownOutcomeError(undefined)).toBe(false);
    });
  });

  describe("isCanisterOutOfCycles", () => {
    it("should return true for query error with IC0 codes", () => {
      let queryErrorCode = new UncertifiedRejectErrorCode(
        requestIdOf({}),
        ReplicaRejectCode.CanisterError,
        "There was an error",
        "IC0207",
        []
      );
      let queryError = new AgentError(queryErrorCode, ErrorKindEnum.Unknown);
      expect(isCanisterOutOfCyclesError(queryError)).toBe(true);

      queryErrorCode = new UncertifiedRejectErrorCode(
        requestIdOf({}),
        ReplicaRejectCode.CanisterError,
        "There was an error",
        "IC0503",
        []
      );
      queryError = new AgentError(queryErrorCode, ErrorKindEnum.Unknown);
      expect(isCanisterOutOfCyclesError(queryError)).toBe(true);

      queryErrorCode = new UncertifiedRejectErrorCode(
        requestIdOf({}),
        ReplicaRejectCode.CanisterError,
        "There was an error",
        "IC0",
        []
      );
      queryError = new AgentError(queryErrorCode, ErrorKindEnum.Unknown);
      expect(isCanisterOutOfCyclesError(queryError)).toBe(true);
    });

    it("should return true for update error with IC0207 code", () => {
      let updateErrorCode = new CertifiedRejectErrorCode(
        requestIdOf({}),
        ReplicaRejectCode.CanisterError,
        "There was an error",
        "IC0207"
      );
      let updateError = new AgentError(updateErrorCode, ErrorKindEnum.Unknown);
      expect(isCanisterOutOfCyclesError(updateError)).toBe(true);

      updateErrorCode = new CertifiedRejectErrorCode(
        requestIdOf({}),
        ReplicaRejectCode.CanisterError,
        "There was an error",
        "IC0503"
      );

      updateError = new AgentError(updateErrorCode, ErrorKindEnum.Unknown);
      expect(isCanisterOutOfCyclesError(updateError)).toBe(true);

      updateErrorCode = new CertifiedRejectErrorCode(
        requestIdOf({}),
        ReplicaRejectCode.CanisterError,
        "There was an error",
        "IC0"
      );
      updateError = new AgentError(updateErrorCode, ErrorKindEnum.Unknown);
      expect(isCanisterOutOfCyclesError(updateError)).toBe(true);
    });

    it("should return false for invalid inputs", () => {
      expect(isCanisterOutOfCyclesError(null)).toBe(false);
      expect(isCanisterOutOfCyclesError(undefined)).toBe(false);
      expect(isCanisterOutOfCyclesError("string error")).toBe(false);
      expect(isCanisterOutOfCyclesError(123)).toBe(false);
      expect(isCanisterOutOfCyclesError({})).toBe(false);
      expect(isCanisterOutOfCyclesError({ type: "unknown" })).toBe(false);
    });
  });

  describe("isMethodNotFoundError", () => {
    const rejectError = (rejectErrorCode: string | undefined) =>
      new AgentError(
        new UncertifiedRejectErrorCode(
          requestIdOf({}),
          ReplicaRejectCode.CanisterError,
          "Canister has no query method 'list_topics'",
          rejectErrorCode,
          []
        ),
        ErrorKindEnum.Unknown
      );

    it("should return true for a query error with the IC0536 code", () => {
      expect(isMethodNotFoundError(rejectError("IC0536"))).toBe(true);
    });

    it("should return true for an update error with the IC0536 code", () => {
      const updateError = new AgentError(
        new CertifiedRejectErrorCode(
          requestIdOf({}),
          ReplicaRejectCode.CanisterError,
          "Canister has no update method 'list_topics'",
          "IC0536"
        ),
        ErrorKindEnum.Unknown
      );

      expect(isMethodNotFoundError(updateError)).toBe(true);
    });

    it("should return false for other reject codes", () => {
      expect(isMethodNotFoundError(rejectError("IC0503"))).toBe(false);
      expect(isMethodNotFoundError(rejectError(undefined))).toBe(false);
    });

    it("should return false for other errors", () => {
      expect(isMethodNotFoundError(new Error("Failed to fetch"))).toBe(false);
      expect(isMethodNotFoundError("string error")).toBe(false);
      expect(isMethodNotFoundError(undefined)).toBe(false);
    });
  });
});

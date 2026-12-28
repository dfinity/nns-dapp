import * as icrcLedgerApi from "$lib/api/icrc-ledger.api";
import * as governanceApi from "$lib/api/sns-governance.api";
import { HOTKEY_PERMISSIONS } from "$lib/constants/sns-neurons.constants";
import { snsTokenSymbolSelectedStore } from "$lib/derived/sns/sns-token-symbol-selected.store";
import { toastsStore } from "$lib/gix";
import * as services from "$lib/services/sns-neurons.services";
import {
  disburse,
  disburseMaturity,
  increaseStakeNeuron,
  stakeMaturity,
  startDissolving,
  stopDissolving,
  toggleAutoStakeMaturity,
  updateDelay,
} from "$lib/services/sns-neurons.services";
import { snsNeuronsStore } from "$lib/stores/sns-neurons.store";
import { tokensStore } from "$lib/stores/tokens.store";
import type { SnsTopicFollowing } from "$lib/types/sns";
import { enumValues } from "$lib/utils/enum.utils";
import {
  getSnsNeuronIdAsHexString,
  subaccountToHexString,
} from "$lib/utils/sns-neuron.utils";
import { numberToUlps } from "$lib/utils/token.utils";
import { bytesToHexString } from "$lib/utils/utils";
import {
  mockIdentity,
  mockPrincipal,
  resetIdentity,
} from "$tests/mocks/auth.store.mock";
import en from "$tests/mocks/i18n.mock";
import { mockSnsMainAccount } from "$tests/mocks/sns-accounts.mock";
import {
  buildMockSnsNeuronsStoreSubscribe,
  createMockSnsNeuron,
  mockSnsNeuron,
} from "$tests/mocks/sns-neurons.mock";
import {
  mockSnsToken,
  mockTokenStore,
  principal,
} from "$tests/mocks/sns-projects.mock";
import { setSnsProjects } from "$tests/utils/sns.test-utils";
import { runResolvedPromises } from "$tests/utils/timers.test-utils";
import {
  arrayOfNumberToUint8Array,
  fromDefinedNullable,
  fromNullable,
} from "@dfinity/utils";
import { IcrcTransferError } from "@icp-sdk/canisters/ledger/icrc";
import { NeuronState } from "@icp-sdk/canisters/nns";
import {
  SnsNeuronPermissionType,
  neuronSubaccount,
  type SnsGovernanceDid,
} from "@icp-sdk/canisters/sns";
import { HttpFetchErrorCode, TransportError } from "@icp-sdk/core/agent";
import { Principal } from "@icp-sdk/core/principal";
import { tick } from "svelte";
import { get } from "svelte/store";
import type { MockInstance } from "vitest";

const {
  syncSnsNeurons,
  getSnsNeuron,
  addHotkey,
  removeHotkey,
  splitNeuron,
  stakeNeuron,
  loadSnsNeurons,
  addFollowee,
  setFollowing,
} = services;

describe("sns-neurons-services", () => {
  const allPermissions = Int32Array.from(enumValues(SnsNeuronPermissionType));
  const subaccount = neuronSubaccount({
    controller: mockIdentity.getPrincipal(),
    index: 0,
  });
  const neuronId: SnsGovernanceDid.NeuronId = { id: subaccount };
  const neuron: SnsGovernanceDid.Neuron = {
    ...mockSnsNeuron,
    id: [neuronId] as [SnsGovernanceDid.NeuronId],
    permissions: [
      {
        principal: [mockIdentity.getPrincipal()],
        permission_type: allPermissions,
      },
    ],
  };

  beforeEach(() => {
    resetIdentity();
    vi.spyOn(console, "error").mockReturnValue(undefined);
  });

  describe("syncSnsNeurons", () => {
    beforeEach(() => {
      setSnsProjects([
        {
          rootCanisterId: mockPrincipal,
        },
      ]);
    });

    it("should call api.querySnsNeurons and load neurons in store", async () => {
      const spyQuery = vi
        .spyOn(governanceApi, "querySnsNeurons")
        .mockImplementation(() => Promise.resolve([neuron]));

      await syncSnsNeurons(mockPrincipal);

      await tick();
      const store = get(snsNeuronsStore);
      expect(store[mockPrincipal.toText()]?.neurons).toHaveLength(1);
      expect(spyQuery).toBeCalled();
    });

    it("should make only the update call with the update strategy", async () => {
      const spyQuery = vi
        .spyOn(governanceApi, "querySnsNeurons")
        .mockResolvedValue([neuron]);

      await syncSnsNeurons(mockPrincipal, { strategy: "update" });

      expect(spyQuery).toHaveBeenCalledTimes(1);
      expect(spyQuery).toHaveBeenCalledWith(
        expect.objectContaining({ certified: true })
      );
      expect(get(snsNeuronsStore)[mockPrincipal.toText()]).toEqual({
        neurons: [neuron],
        certified: true,
      });
    });

    it("should not replace the neurons with the response of an older load", async () => {
      const olderNeuron = { ...neuron, id: [{ id: Uint8Array.from([9, 9]) }] };
      let resolveOlderLoad: (neurons: SnsGovernanceDid.Neuron[]) => void;
      vi.spyOn(governanceApi, "querySnsNeurons")
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveOlderLoad = resolve;
            })
        )
        .mockResolvedValue([neuron]);

      const olderLoad = syncSnsNeurons(mockPrincipal, { strategy: "update" });
      await syncSnsNeurons(mockPrincipal, { strategy: "update" });
      resolveOlderLoad([olderNeuron as SnsGovernanceDid.Neuron]);
      await olderLoad;

      expect(get(snsNeuronsStore)[mockPrincipal.toText()]).toEqual({
        neurons: [neuron],
        certified: true,
      });
    });

    it("should not replace the neurons of a later load that failed", async () => {
      vi.spyOn(console, "error").mockReturnValue(undefined);
      const olderNeuron = { ...neuron, id: [{ id: Uint8Array.from([9, 9]) }] };
      let resolveOlderLoad: (neurons: SnsGovernanceDid.Neuron[]) => void;
      vi.spyOn(governanceApi, "querySnsNeurons")
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveOlderLoad = resolve;
            })
        )
        .mockRejectedValueOnce(new Error("Test error"));

      const olderLoad = syncSnsNeurons(mockPrincipal, { strategy: "update" });
      await syncSnsNeurons(mockPrincipal, { strategy: "update" });
      expect(get(snsNeuronsStore)[mockPrincipal.toText()]).toBeUndefined();

      resolveOlderLoad([olderNeuron as SnsGovernanceDid.Neuron]);
      await olderLoad;

      expect(get(snsNeuronsStore)[mockPrincipal.toText()]).toBeUndefined();
    });

    it("should keep a pending certified load when a later query-only load ends", async () => {
      const queryNeuron = { ...neuron, id: [{ id: Uint8Array.from([9, 9]) }] };
      let resolveCertified: (neurons: SnsGovernanceDid.Neuron[]) => void;
      vi.spyOn(governanceApi, "querySnsNeurons").mockImplementation(
        ({ certified }) =>
          certified
            ? new Promise((resolve) => {
                resolveCertified = resolve;
              })
            : Promise.resolve([queryNeuron as SnsGovernanceDid.Neuron])
      );

      const certifiedLoad = syncSnsNeurons(mockPrincipal, {
        strategy: "update",
      });
      await loadSnsNeurons({ rootCanisterId: mockPrincipal, certified: false });
      resolveCertified([neuron]);
      await certifiedLoad;

      expect(get(snsNeuronsStore)[mockPrincipal.toText()]).toEqual({
        neurons: [neuron],
        certified: true,
      });
    });

    it("should write an older query-only load before a later load writes the store", async () => {
      const queryNeuron = { ...neuron, id: [{ id: Uint8Array.from([9, 9]) }] };
      let resolveCertified: (neurons: SnsGovernanceDid.Neuron[]) => void;
      let resolveQuery: (neurons: SnsGovernanceDid.Neuron[]) => void;
      vi.spyOn(governanceApi, "querySnsNeurons").mockImplementation(
        ({ certified }) =>
          new Promise((resolve) => {
            if (certified) {
              resolveCertified = resolve;
            } else {
              resolveQuery = resolve;
            }
          })
      );

      const queryLoad = loadSnsNeurons({
        rootCanisterId: mockPrincipal,
        certified: false,
      });
      const certifiedLoad = syncSnsNeurons(mockPrincipal, {
        strategy: "update",
      });
      await runResolvedPromises();
      resolveQuery([queryNeuron as SnsGovernanceDid.Neuron]);
      await queryLoad;

      expect(get(snsNeuronsStore)[mockPrincipal.toText()]).toEqual({
        neurons: [queryNeuron],
        certified: false,
      });

      resolveCertified([neuron]);
      await certifiedLoad;

      expect(get(snsNeuronsStore)[mockPrincipal.toText()]).toEqual({
        neurons: [neuron],
        certified: true,
      });
    });

    it("should write a certified load over the query response of a later load", async () => {
      const laterQueryNeuron = {
        ...neuron,
        id: [{ id: Uint8Array.from([9, 9]) }],
      } as SnsGovernanceDid.Neuron;
      const certifiedResponses: Array<
        (neurons: SnsGovernanceDid.Neuron[]) => void
      > = [];
      vi.spyOn(governanceApi, "querySnsNeurons").mockImplementation(
        ({ certified }) =>
          certified
            ? new Promise((resolve) => certifiedResponses.push(resolve))
            : Promise.resolve([laterQueryNeuron])
      );

      const olderLoad = syncSnsNeurons(mockPrincipal, { strategy: "update" });
      await runResolvedPromises();
      syncSnsNeurons(mockPrincipal, { strategy: "query_and_update" });
      await runResolvedPromises();
      expect(get(snsNeuronsStore)[mockPrincipal.toText()]).toEqual({
        neurons: [laterQueryNeuron],
        certified: false,
      });

      certifiedResponses[0]([neuron]);
      await olderLoad;

      expect(get(snsNeuronsStore)[mockPrincipal.toText()]).toEqual({
        neurons: [neuron],
        certified: true,
      });
    });

    it("should not replace certified neurons with a query-only load", async () => {
      snsNeuronsStore.setNeurons({
        rootCanisterId: mockPrincipal,
        neurons: [neuron],
        certified: true,
      });
      vi.spyOn(governanceApi, "querySnsNeurons").mockResolvedValue([]);

      await loadSnsNeurons({ rootCanisterId: mockPrincipal, certified: false });

      expect(get(snsNeuronsStore)[mockPrincipal.toText()]).toEqual({
        neurons: [neuron],
        certified: true,
      });
    });

    it("should empty store if update call fails", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);

      snsNeuronsStore.setNeurons({
        rootCanisterId: mockPrincipal,
        neurons: [mockSnsNeuron],
        certified: true,
      });
      const spyQuery = vi
        .spyOn(governanceApi, "querySnsNeurons")
        .mockImplementation(() => Promise.reject(undefined));

      await syncSnsNeurons(mockPrincipal);

      await tick();
      const store = get(snsNeuronsStore);
      expect(store[mockPrincipal.toText()]).toBeUndefined();
      expect(spyQuery).toBeCalled();
    });

    it("should not empty store if query call fails but update call succeeds", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);

      snsNeuronsStore.setNeurons({
        rootCanisterId: mockPrincipal,
        neurons: [mockSnsNeuron],
        certified: true,
      });
      const spyQuery = vi
        .spyOn(governanceApi, "querySnsNeurons")
        .mockImplementation(async ({ certified }) => {
          if (!certified) {
            throw new Error();
          }
          return [neuron];
        });

      await syncSnsNeurons(mockPrincipal);

      await tick();
      const store = get(snsNeuronsStore);
      expect(store[mockPrincipal.toText()]).not.toBeUndefined();
      expect(spyQuery).toBeCalled();
    });
  });

  describe("loadSnsNeurons", () => {
    beforeEach(() => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
    });

    it("should call api.querySnsNeurons and load neurons in store", async () => {
      const spyQuery = vi
        .spyOn(governanceApi, "querySnsNeurons")
        .mockImplementation(() => Promise.resolve([neuron]));
      await loadSnsNeurons({ rootCanisterId: mockPrincipal, certified: true });

      await tick();
      const store = get(snsNeuronsStore);
      expect(store[mockPrincipal.toText()]?.neurons).toHaveLength(1);
      expect(spyQuery).toBeCalled();
    });
  });

  describe("getSnsNeuron", () => {
    beforeEach(() => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
    });
    it("should call api.querySnsNeuron and call load neuron when neuron not in store", () =>
      new Promise<void>((done) => {
        const subaccount = neuronSubaccount({
          controller: mockIdentity.getPrincipal(),
          index: 0,
        });
        const neuronId: SnsGovernanceDid.NeuronId = { id: subaccount };
        const neuron = {
          ...mockSnsNeuron,
          id: [neuronId] as [SnsGovernanceDid.NeuronId],
        };
        const spyQuery = vi
          .spyOn(governanceApi, "getSnsNeuron")
          .mockImplementation(() => Promise.resolve(neuron));
        const onLoad = async ({
          neuron: neuronToLoad,
          certified,
        }: {
          neuron: SnsGovernanceDid.Neuron;
          certified: boolean;
        }) => {
          expect(spyQuery).toBeCalled();
          expect(neuronToLoad).toEqual(neuron);
          if (certified) {
            done();
          }
        };
        getSnsNeuron({
          neuronIdHex: bytesToHexString(
            Array.from(mockSnsNeuron.id[0]?.id as Uint8Array)
          ),
          rootCanisterId: mockPrincipal,
          onLoad,
        });
      }));

    it("should return neuron if it's in the store", () =>
      new Promise<void>((done) => {
        const spyQuery = vi
          .spyOn(governanceApi, "getSnsNeuron")
          .mockImplementation(() => Promise.resolve(mockSnsNeuron));
        snsNeuronsStore.setNeurons({
          rootCanisterId: mockPrincipal,
          neurons: [mockSnsNeuron],
          certified: true,
        });
        const onLoad = ({
          neuron,
          certified,
        }: {
          neuron: SnsGovernanceDid.Neuron;
          certified: boolean;
        }) => {
          expect(spyQuery).not.toBeCalled();
          expect(neuron).toEqual(mockSnsNeuron);
          if (certified) {
            done();
          }
        };
        getSnsNeuron({
          neuronIdHex: bytesToHexString(
            Array.from(mockSnsNeuron.id[0]?.id as Uint8Array)
          ),
          rootCanisterId: mockPrincipal,
          onLoad,
        });
      }));

    it("should call api even if it's in the store when forceFetch", () =>
      new Promise<void>((done) => {
        const spyQuery = vi
          .spyOn(governanceApi, "getSnsNeuron")
          .mockImplementation(() => Promise.resolve({ ...mockSnsNeuron }));
        snsNeuronsStore.setNeurons({
          rootCanisterId: mockPrincipal,
          neurons: [mockSnsNeuron],
          certified: true,
        });
        const onLoad = ({
          neuron,
          certified,
        }: {
          neuron: SnsGovernanceDid.Neuron;
          certified: boolean;
        }) => {
          expect(spyQuery).toBeCalled();
          expect(neuron).not.toBe(mockSnsNeuron);
          if (certified) {
            done();
          }
        };
        getSnsNeuron({
          forceFetch: true,
          neuronIdHex: bytesToHexString(
            Array.from(mockSnsNeuron.id[0]?.id as Uint8Array)
          ),
          rootCanisterId: mockPrincipal,
          onLoad,
        });
      }));

    it("should call onError callback when call failes", () =>
      new Promise<void>((done) => {
        const spyQuery = vi
          .spyOn(governanceApi, "getSnsNeuron")
          .mockImplementation(() => Promise.reject());
        const onLoad = vi.fn();
        const onError = ({ certified }: { certified: boolean }) => {
          expect(spyQuery).toBeCalled();
          expect(onLoad).not.toBeCalled();
          if (certified) {
            done();
          }
        };
        getSnsNeuron({
          neuronIdHex: bytesToHexString(
            Array.from(mockSnsNeuron.id[0]?.id as Uint8Array)
          ),
          rootCanisterId: mockPrincipal,
          onLoad,
          onError,
        });
      }));
  });

  describe("addHotkey", () => {
    it("should call api.addNeuronPermissions", async () => {
      const spyAdd = vi
        .spyOn(governanceApi, "addNeuronPermissions")
        .mockImplementation(() => Promise.resolve());
      const hotkey = Principal.fromText("aaaaa-aa");
      const { success } = await addHotkey({
        neuronId: mockSnsNeuron.id[0] as SnsGovernanceDid.NeuronId,
        hotkey,
        rootCanisterId: mockPrincipal,
      });
      expect(success).toBeTruthy();
      expect(spyAdd).toBeCalledWith({
        neuronId: mockSnsNeuron.id[0] as SnsGovernanceDid.NeuronId,
        identity: mockIdentity,
        principal: hotkey,
        rootCanisterId: mockPrincipal,
        permissions: HOTKEY_PERMISSIONS,
      });
    });
  });

  describe("removeHotkey", () => {
    it("should call api.addNeuronPermissions", async () => {
      const spyAdd = vi
        .spyOn(governanceApi, "removeNeuronPermissions")
        .mockImplementation(() => Promise.resolve());
      const hotkey = "aaaaa-aa";
      const { success } = await removeHotkey({
        neuronId: mockSnsNeuron.id[0] as SnsGovernanceDid.NeuronId,
        hotkey,
        rootCanisterId: mockPrincipal,
      });
      expect(success).toBeTruthy();
      expect(spyAdd).toBeCalledWith({
        neuronId: mockSnsNeuron.id[0] as SnsGovernanceDid.NeuronId,
        identity: mockIdentity,
        principal: Principal.fromText(hotkey),
        rootCanisterId: mockPrincipal,
        permissions: HOTKEY_PERMISSIONS,
      });
    });
  });

  describe("disburse", () => {
    it("should call api.disburse", async () => {
      const neuronId = mockSnsNeuron.id[0] as SnsGovernanceDid.NeuronId;
      const identity = mockIdentity;
      const rootCanisterId = mockPrincipal;

      const spyOnDisburse = vi
        .spyOn(governanceApi, "disburse")
        .mockImplementation(() => Promise.resolve());

      const { success } = await disburse({
        rootCanisterId,
        neuronId,
      });

      expect(success).toBeTruthy();

      expect(spyOnDisburse).toBeCalledWith({
        neuronId,
        identity,
        rootCanisterId,
      });
    });
  });

  describe("start dissolving", () => {
    it("should call sns api startDissolving", async () => {
      const neuronId = mockSnsNeuron.id[0] as SnsGovernanceDid.NeuronId;
      const identity = mockIdentity;
      const rootCanisterId = mockPrincipal;

      const spyOnStartDissolving = vi
        .spyOn(governanceApi, "startDissolving")
        .mockImplementation(() => Promise.resolve());

      const { success } = await startDissolving({
        rootCanisterId,
        neuronId,
      });

      expect(success).toBeTruthy();

      expect(spyOnStartDissolving).toBeCalledWith({
        neuronId,
        identity,
        rootCanisterId,
      });
    });
  });

  describe("stop dissolving", () => {
    it("should call sns api stopDissolving", async () => {
      const neuronId = mockSnsNeuron.id[0] as SnsGovernanceDid.NeuronId;
      const identity = mockIdentity;
      const rootCanisterId = mockPrincipal;

      const spyOnStopDissolving = vi
        .spyOn(governanceApi, "stopDissolving")
        .mockImplementation(() => Promise.resolve());

      const { success } = await stopDissolving({
        rootCanisterId,
        neuronId,
      });

      expect(success).toBeTruthy();

      expect(spyOnStopDissolving).toBeCalledWith({
        neuronId,
        identity,
        rootCanisterId,
      });
    });
  });

  describe("updateDelay ", () => {
    let spyOnIncreaseDissolveDelay;
    const nowInSeconds = 10;
    const now = nowInSeconds * 1000;
    beforeEach(() => {
      spyOnIncreaseDissolveDelay = vi
        .spyOn(governanceApi, "increaseDissolveDelay")
        .mockImplementation(() => Promise.resolve());
      vi.useFakeTimers().setSystemTime(now);
      spyOnIncreaseDissolveDelay.mockClear();
    });

    it("should call sns api setDissolveDelay with additional dissolve delay in seconds", async () => {
      const mockNeuronWithWhenDissolvedTS = createMockSnsNeuron({
        state: NeuronState.Dissolving,
        whenDissolvedTimestampSeconds: BigInt(100),
      });

      const neuronId = fromDefinedNullable(mockNeuronWithWhenDissolvedTS.id);
      const identity = mockIdentity;
      const rootCanisterId = mockPrincipal;
      const delayInSeconds = 150;
      const { success } = await updateDelay({
        rootCanisterId,
        dissolveDelaySeconds: delayInSeconds,
        neuron: mockNeuronWithWhenDissolvedTS,
      });

      expect(success).toBeTruthy();

      expect(spyOnIncreaseDissolveDelay).toBeCalledWith({
        neuronId,
        identity,
        rootCanisterId,
        additionalDissolveDelaySeconds: 60,
      });
    });
  });

  describe("staking transfers", () => {
    const rootCanisterId = mockPrincipal;
    const ledgerCanisterId = principal(5);
    const governanceCanisterId = principal(6);
    const fee = 100n;
    const nextIndex = 3n;
    const neuronAccount = (index: bigint) => ({
      owner: governanceCanisterId,
      subaccount: Uint8Array.from(
        neuronSubaccount({
          controller: mockIdentity.getPrincipal(),
          index: Number(index),
        })
      ),
    });
    const nextAccount = neuronAccount(nextIndex);
    const lostReplyError = () =>
      TransportError.fromCode(new HttpFetchErrorCode(new Error("fetch")));
    const duplicateError = new IcrcTransferError({
      errorType: { Duplicate: { duplicate_of: 10n } },
      msg: "test",
    });
    let icrcTransferSpy: MockInstance<typeof icrcLedgerApi.icrcTransfer>;
    let refreshNeuronSpy: MockInstance<typeof governanceApi.refreshNeuron>;
    let claimNeuronSpy: MockInstance<typeof governanceApi.claimNeuron>;
    let querySnsNeuronsSpy: MockInstance<typeof governanceApi.querySnsNeurons>;
    let queryIcrcBalanceSpy: MockInstance<
      typeof icrcLedgerApi.queryIcrcBalance
    >;

    const mockNextIndex = (index: bigint) =>
      vi.spyOn(governanceApi, "nextNeuronAccount").mockResolvedValue({
        account: neuronAccount(index),
        index,
      });

    const setProject = (
      params: { fee?: bigint; neuronMinimumStakeE8s?: bigint } = {}
    ) =>
      setSnsProjects([
        {
          rootCanisterId,
          ledgerCanisterId,
          governanceCanisterId,
          tokenMetadata: { ...mockSnsToken, fee: params.fee ?? fee },
          neuronMinimumStakeE8s: params.neuronMinimumStakeE8s ?? 100_000_000n,
        },
      ]);

    beforeEach(() => {
      vi.useFakeTimers({ now: 1_000_000_000_000, toFake: ["Date"] });
      setProject();
      icrcTransferSpy = vi
        .spyOn(icrcLedgerApi, "icrcTransfer")
        .mockResolvedValue(1n);
      queryIcrcBalanceSpy = vi
        .spyOn(icrcLedgerApi, "queryIcrcBalance")
        .mockResolvedValue(0n);
      refreshNeuronSpy = vi
        .spyOn(governanceApi, "refreshNeuron")
        .mockResolvedValue(undefined);
      claimNeuronSpy = vi
        .spyOn(governanceApi, "claimNeuron")
        .mockResolvedValue(neuronId);
      querySnsNeuronsSpy = vi
        .spyOn(governanceApi, "querySnsNeurons")
        .mockResolvedValue([mockSnsNeuron]);
      mockNextIndex(nextIndex);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    describe("stakeNeuron", () => {
      const stake = () =>
        stakeNeuron({ rootCanisterId, amount: 2, account: mockSnsMainAccount });

      it("should transfer to the next neuron account and claim the neuron", async () => {
        expect(await stake()).toEqual({ success: true, neuronClaimed: true });

        expect(icrcTransferSpy).toBeCalledTimes(1);
        expect(icrcTransferSpy).toBeCalledWith({
          identity: mockIdentity,
          canisterId: ledgerCanisterId,
          to: nextAccount,
          amount: 200_000_000n,
          fee,
          createdAt: 1_000_000_000_000_000_000n,
          memo: new Uint8Array([0, 0, 0, 0, 0, 0, 0, 3]),
        });
        expect(claimNeuronSpy).toBeCalledTimes(1);
        expect(claimNeuronSpy).toBeCalledWith({
          rootCanisterId,
          identity: mockIdentity,
          memo: nextIndex,
          controller: mockIdentity.getPrincipal(),
          subaccount: nextAccount.subaccount,
        });
        expect(querySnsNeuronsSpy).toBeCalled();
        expect(queryIcrcBalanceSpy).toBeCalled();
      });

      it("should not transfer if fee is not present", async () => {
        tokensStore.reset();
        setSnsProjects([]);

        expect(await stake()).toEqual({ success: false });
        expect(icrcTransferSpy).not.toBeCalled();
      });

      it("should transfer if fee is 0", async () => {
        setProject({ fee: 0n });

        expect(await stake()).toMatchObject({ success: true });
        expect(icrcTransferSpy).toBeCalledWith(
          expect.objectContaining({ fee: 0n })
        );
      });

      it("should fail if staked amount is too low", async () => {
        setProject({ neuronMinimumStakeE8s: 200_000_001n });

        expect(await stake()).toEqual({ success: false });

        expect(icrcTransferSpy).not.toBeCalled();
        expect(querySnsNeuronsSpy).not.toBeCalled();
        expect(get(toastsStore)).toMatchObject([
          {
            level: "error",
            text: "There was an error while staking the neuron.",
          },
        ]);
      });

      it("should repeat the same transfer if the neuron was claimed after a lost reply", async () => {
        icrcTransferSpy
          .mockRejectedValueOnce(lostReplyError())
          .mockRejectedValueOnce(duplicateError);
        const getNeuronBalanceSpy = vi
          .spyOn(governanceApi, "getNeuronBalance")
          .mockResolvedValue(200_000_000n);

        await stake();
        mockNextIndex(nextIndex + 1n);
        vi.setSystemTime(Date.now() + 1_000);
        const result = await stake();

        expect(result).toMatchObject({ success: true, alreadySent: true });
        expect(icrcTransferSpy.mock.calls[1]).toEqual(
          icrcTransferSpy.mock.calls[0]
        );
        expect(getNeuronBalanceSpy).toBeCalledTimes(1);
        expect(getNeuronBalanceSpy).toBeCalledWith({
          rootCanisterId,
          neuronId: { id: nextAccount.subaccount },
          certified: true,
          identity: mockIdentity,
        });
      });

      it("should not pay again if the balance of the claimed neuron changed", async () => {
        icrcTransferSpy.mockRejectedValueOnce(lostReplyError());
        vi.spyOn(governanceApi, "getNeuronBalance").mockResolvedValue(
          700_000_000n
        );

        await stake();
        toastsStore.reset();
        mockNextIndex(nextIndex + 1n);
        const result = await stake();

        expect(result).toEqual({ success: false, unknownOutcome: true });
        expect(icrcTransferSpy).toBeCalledTimes(1);
        expect(get(toastsStore)).toMatchObject([
          { level: "error", text: en.error__sns.sns_stake_unconfirmed },
        ]);
      });

      it("should not pay again if another tab completes the earlier stake", async () => {
        icrcTransferSpy.mockRejectedValueOnce(lostReplyError());
        vi.spyOn(governanceApi, "getNeuronBalance").mockImplementation(
          async () => {
            localStorage.clear();
            return 200_000_000n;
          }
        );

        await stake();
        toastsStore.reset();
        mockNextIndex(nextIndex + 1n);
        const result = await stake();

        expect(result).toEqual({ success: false, unknownOutcome: true });
        expect(icrcTransferSpy).toBeCalledTimes(1);
        expect(get(toastsStore)).toMatchObject([
          { level: "error", text: en.error__sns.sns_stake_unconfirmed },
        ]);
      });

      it("should succeed if the neurons cannot be loaded after the stake", async () => {
        querySnsNeuronsSpy.mockRejectedValue(new Error("test"));

        expect(await stake()).toEqual({ success: true, neuronClaimed: true });
        expect(get(toastsStore)).toMatchObject([{ level: "error" }]);
      });

      it("should not claim the neuron after an unknown outcome", async () => {
        icrcTransferSpy.mockRejectedValue(lostReplyError());

        expect(await stake()).toEqual({ success: false, unknownOutcome: true });

        expect(claimNeuronSpy).not.toBeCalled();
        expect(get(toastsStore)).toMatchObject([
          { level: "error", text: en.error.transaction_unknown_outcome },
        ]);
      });

      it("should repeat the same transfer after a lost reply and claim the neuron", async () => {
        icrcTransferSpy
          .mockRejectedValueOnce(lostReplyError())
          .mockRejectedValueOnce(duplicateError);

        await stake();
        vi.setSystemTime(Date.now() + 1_000);
        const result = await stake();

        expect(result).toEqual({
          success: true,
          alreadySent: true,
          neuronClaimed: true,
        });
        expect(icrcTransferSpy).toBeCalledTimes(2);
        expect(icrcTransferSpy.mock.calls[1]).toEqual(
          icrcTransferSpy.mock.calls[0]
        );
        expect(claimNeuronSpy).toBeCalledTimes(1);
      });

      it("should warn if the claim fails after the transfer", async () => {
        claimNeuronSpy.mockRejectedValue(new Error("test"));

        expect(await stake()).toEqual({ success: true, neuronClaimed: false });

        expect(get(toastsStore)).toMatchObject([
          { level: "warn", text: en.error__sns.sns_stake_claim_failed },
        ]);
      });
    });

    describe("increaseStakeNeuron", () => {
      const topUp = () =>
        increaseStakeNeuron({
          rootCanisterId,
          amount: 2,
          account: mockSnsMainAccount,
          neuronId,
        });

      it("should transfer to the neuron account and refresh the neuron", async () => {
        expect(await topUp()).toEqual({ success: true, stakeRefreshed: true });

        expect(icrcTransferSpy).toBeCalledTimes(1);
        expect(icrcTransferSpy).toBeCalledWith({
          identity: mockIdentity,
          canisterId: ledgerCanisterId,
          to: {
            owner: governanceCanisterId,
            subaccount: Uint8Array.from(neuronId.id),
          },
          amount: 200_000_000n,
          fee,
          createdAt: 1_000_000_000_000_000_000n,
        });
        expect(refreshNeuronSpy).toBeCalledTimes(1);
        expect(refreshNeuronSpy).toBeCalledWith({
          rootCanisterId,
          identity: mockIdentity,
          neuronId,
        });
        expect(queryIcrcBalanceSpy).toBeCalled();
      });

      it("should repeat the same transfer after a lost reply and refresh the neuron", async () => {
        icrcTransferSpy
          .mockRejectedValueOnce(lostReplyError())
          .mockRejectedValueOnce(duplicateError);

        expect(await topUp()).toEqual({ success: false, unknownOutcome: true });
        expect(refreshNeuronSpy).toBeCalledTimes(1);

        vi.setSystemTime(Date.now() + 1_000);
        expect(await topUp()).toEqual({
          success: true,
          alreadySent: true,
          stakeRefreshed: true,
        });

        expect(icrcTransferSpy).toBeCalledTimes(2);
        expect(icrcTransferSpy.mock.calls[1]).toEqual(
          icrcTransferSpy.mock.calls[0]
        );
        expect(refreshNeuronSpy).toBeCalledTimes(2);
      });

      it("should warn if the refresh fails after the transfer", async () => {
        refreshNeuronSpy.mockRejectedValue(new Error("test"));

        expect(await topUp()).toEqual({ success: true, stakeRefreshed: false });

        expect(get(toastsStore)).toMatchObject([
          {
            level: "warn",
            text: en.error__sns.sns_increase_stake_refresh_failed,
          },
        ]);
      });

      it("should not refresh the neuron if the ledger rejects the transfer", async () => {
        icrcTransferSpy.mockRejectedValue(
          new IcrcTransferError({
            errorType: { InsufficientFunds: { balance: 0n } },
            msg: "test",
          })
        );

        expect(await topUp()).toEqual({ success: false });

        expect(refreshNeuronSpy).not.toBeCalled();
        expect(get(toastsStore)).toMatchObject([
          { level: "error", text: en.error__sns.ledger_insufficient_funds },
        ]);
      });
    });
  });

  describe("stakeMaturity", () => {
    it("should call api.stakeMaturity", async () => {
      const neuronId = mockSnsNeuron.id[0] as SnsGovernanceDid.NeuronId;
      const identity = mockIdentity;
      const rootCanisterId = mockPrincipal;
      const percentageToStake = 60;

      const spyOnStakeMaturity = vi
        .spyOn(governanceApi, "stakeMaturity")
        .mockImplementation(() => Promise.resolve());

      const { success } = await stakeMaturity({
        neuronId,
        rootCanisterId,
        percentageToStake,
      });

      expect(success).toBeTruthy();

      expect(spyOnStakeMaturity).toBeCalledWith({
        neuronId,
        rootCanisterId,
        percentageToStake,
        identity,
      });
    });
  });

  describe("disburseMaturity", () => {
    const rootCanisterId = mockPrincipal;
    const neuronId = mockSnsNeuron.id[0] as SnsGovernanceDid.NeuronId;
    const identity = mockIdentity;
    const percentageToDisburse = 75;
    const ownerText =
      "k2t6j-2nvnp-4zjm3-25dtz-6xhaa-c7boj-5gayf-oj3xs-i43lp-teztq-6ae";
    const owner = Principal.fromText(ownerText);
    const subaccount = new Uint8Array(32).fill(0);
    subaccount[31] = 1;
    let spyOnDisburseMaturity: MockInstance;

    beforeEach(() => {
      spyOnDisburseMaturity = vi
        .spyOn(governanceApi, "disburseMaturity")
        .mockImplementation(() => Promise.resolve());
    });

    it("should call api.disburseMaturity with account destinatoin", async () => {
      expect(spyOnDisburseMaturity).not.toBeCalled();
      const { success } = await disburseMaturity({
        neuronId,
        rootCanisterId,
        percentageToDisburse,
      });

      expect(success).toBeTruthy();

      expect(spyOnDisburseMaturity).toBeCalledWith({
        neuronId,
        rootCanisterId,
        percentageToDisburse,
        identity,
      });
    });

    it("should decode the destination address to an ICRC account", async () => {
      const checksum = "6cc627i";
      const destinationAddress = `${ownerText}-${checksum}.1`;
      expect(spyOnDisburseMaturity).not.toBeCalled();
      await disburseMaturity({
        rootCanisterId,
        neuronId: mockSnsNeuron.id[0],
        percentageToDisburse: 33,
        toAccountAddress: destinationAddress,
      });

      expect(spyOnDisburseMaturity).toBeCalledTimes(1);
      expect(spyOnDisburseMaturity).toBeCalledWith({
        identity,
        rootCanisterId,
        neuronId: mockSnsNeuron.id[0],
        percentageToDisburse: 33,
        toAccount: {
          owner,
          subaccount,
        },
      });
    });

    it("should not call api and show toast error if address can't be decoded", async () => {
      const wrongChecksum = "wrong";
      const destinationAddress = `${ownerText}-${wrongChecksum}.1`;
      expect(spyOnDisburseMaturity).not.toBeCalled();
      expect(get(toastsStore)).toEqual([]);
      await disburseMaturity({
        rootCanisterId,
        neuronId: mockSnsNeuron.id[0],
        percentageToDisburse: 33,
        toAccountAddress: destinationAddress,
      });

      expect(spyOnDisburseMaturity).not.toBeCalled();
      expect(get(toastsStore)).toMatchObject([
        {
          level: "error",
          text: "There was an error while disbursing the maturity of the neuron.",
        },
      ]);
    });
  });

  describe("addFollowee ", () => {
    let setFolloweesSpy;

    const followee1: SnsGovernanceDid.NeuronId = {
      id: arrayOfNumberToUint8Array([1, 2, 3]),
    };
    const followee2: SnsGovernanceDid.NeuronId = {
      id: arrayOfNumberToUint8Array([1, 2, 4]),
    };
    const followeeHex2 = subaccountToHexString(followee2.id);
    const rootCanisterId = mockPrincipal;
    const functionId = 3n;

    beforeEach(() => {
      setFolloweesSpy = vi
        .spyOn(governanceApi, "setFollowees")
        .mockImplementation(() => Promise.resolve());
    });

    it("should call sns api setFollowees with new followee when topic already has followees", async () => {
      const queryNeuronSpy = vi
        .spyOn(governanceApi, "querySnsNeuron")
        .mockResolvedValue(mockSnsNeuron);
      const neuron: SnsGovernanceDid.Neuron = {
        ...mockSnsNeuron,
        followees: [[functionId, { followees: [followee1] }]],
      };
      await addFollowee({
        rootCanisterId,
        neuron,
        functionId,
        followeeHex: followeeHex2,
      });

      expect(setFolloweesSpy).toBeCalledWith({
        neuronId: fromNullable(neuron.id),
        identity: mockIdentity,
        rootCanisterId,
        followees: [followee1, followee2],
        functionId,
      });
      expect(queryNeuronSpy).toBeCalled();
    });

    it("should call sns api setFollowees with new followee when topic has no followees", async () => {
      vi.spyOn(governanceApi, "querySnsNeuron").mockResolvedValue(
        mockSnsNeuron
      );
      const neuron: SnsGovernanceDid.Neuron = {
        ...mockSnsNeuron,
        followees: [[4n, { followees: [followee1] }]],
      };
      await addFollowee({
        rootCanisterId,
        neuron,
        functionId,
        followeeHex: followeeHex2,
      });

      expect(setFolloweesSpy).toBeCalledWith({
        neuronId: fromNullable(neuron.id),
        identity: mockIdentity,
        rootCanisterId,
        followees: [followee2],
        functionId,
      });
    });

    it("should not call sns api setFollowees when new followee is in the list", async () => {
      vi.spyOn(governanceApi, "querySnsNeuron").mockResolvedValue(
        mockSnsNeuron
      );
      expect(get(toastsStore)).toEqual([]);
      const neuron: SnsGovernanceDid.Neuron = {
        ...mockSnsNeuron,
        followees: [[functionId, { followees: [followee2] }]],
      };
      await addFollowee({
        rootCanisterId,
        neuron,
        functionId,
        followeeHex: followeeHex2,
      });

      expect(setFolloweesSpy).not.toBeCalled();
      expect(get(toastsStore)).toMatchObject([
        {
          level: "error",
          text: "You are already following this neuron.",
        },
      ]);
    });

    it("should call sns api setFollowees when new followee is the same neuron", async () => {
      vi.spyOn(governanceApi, "querySnsNeuron").mockResolvedValue(
        mockSnsNeuron
      );
      const neuronIdHext = getSnsNeuronIdAsHexString(mockSnsNeuron);
      await addFollowee({
        rootCanisterId,
        neuron: mockSnsNeuron,
        functionId,
        followeeHex: neuronIdHext,
      });

      expect(setFolloweesSpy).toBeCalledWith({
        neuronId: fromNullable(mockSnsNeuron.id),
        identity: mockIdentity,
        rootCanisterId,
        followees: [mockSnsNeuron.id[0] as SnsGovernanceDid.NeuronId],
        functionId,
      });
      expect(setFolloweesSpy).toBeCalledTimes(1);
    });

    it("should not call sns api setFollowees when new followee does not exist", async () => {
      vi.spyOn(governanceApi, "querySnsNeuron").mockResolvedValue(undefined);
      expect(get(toastsStore)).toEqual([]);
      const neuronIdHext = getSnsNeuronIdAsHexString(mockSnsNeuron);
      await addFollowee({
        rootCanisterId,
        neuron: mockSnsNeuron,
        functionId,
        followeeHex: neuronIdHext,
      });

      expect(setFolloweesSpy).not.toBeCalled();
      expect(get(toastsStore)).toMatchObject([
        {
          level: "error",
          text: "There is no neuron with ID 01050309090302. Please choose a neuron ID from an existing neuron.",
        },
      ]);
    });
  });

  describe("setFollowing ", () => {
    const followee1: SnsGovernanceDid.NeuronId = {
      id: arrayOfNumberToUint8Array([1, 2, 3]),
    };
    const followee2: SnsGovernanceDid.NeuronId = {
      id: arrayOfNumberToUint8Array([1, 2, 4]),
    };
    const rootCanisterId = mockPrincipal;
    const following1: SnsTopicFollowing = {
      topic: "DappCanisterManagement",
      followees: [
        {
          neuronId: { id: followee1.id },
        },
        {
          neuronId: { id: followee2.id },
          alias: "followee2",
        },
      ],
    };
    const following2: SnsTopicFollowing = {
      topic: "CriticalDappOperations",
      followees: [
        {
          neuronId: { id: followee1.id },
        },
      ],
    };

    it("should call sns api setFollowing", async () => {
      const setFollowingSpy = vi
        .spyOn(governanceApi, "setFollowing")
        .mockImplementation(() => Promise.resolve());
      const { success } = await setFollowing({
        rootCanisterId,
        neuronId: neuron.id[0],
        followings: [following1, following2],
      });

      expect(success).toBe(true);
      expect(setFollowingSpy).toBeCalledTimes(1);
      expect(setFollowingSpy).toBeCalledWith({
        neuronId: fromNullable(neuron.id),
        identity: mockIdentity,
        rootCanisterId,
        topicFollowing: [
          {
            topic: { DappCanisterManagement: null },
            followees: [
              {
                neuronId: { ...followee1 },
              },
              {
                neuronId: { ...followee2 },
                alias: "followee2",
              },
            ],
          },
          {
            topic: { CriticalDappOperations: null },
            followees: [
              {
                neuronId: { id: followee1.id },
              },
            ],
          },
        ],
      });
    });

    it("should return success:false on error", async () => {
      const testError = new Error("Test Error");
      const setFollowingSpy = vi
        .spyOn(governanceApi, "setFollowing")
        .mockImplementation(() => Promise.reject(testError));

      const { success, error } = await setFollowing({
        rootCanisterId,
        neuronId: neuron.id[0],
        followings: [following1, following2],
      });

      expect(setFollowingSpy).toBeCalledTimes(1);
      expect(success).toBe(false);
      expect(error).toBe(testError);
    });
  });

  describe("removeFollowee ", () => {
    let setFolloweesSpy;

    const followee1: SnsGovernanceDid.NeuronId = {
      id: arrayOfNumberToUint8Array([1, 2, 3]),
    };
    const followee2: SnsGovernanceDid.NeuronId = {
      id: arrayOfNumberToUint8Array([1, 2, 4]),
    };
    const rootCanisterId = mockPrincipal;
    const functionId = 3n;

    beforeEach(() => {
      setFolloweesSpy = vi
        .spyOn(governanceApi, "setFollowees")
        .mockImplementation(() => Promise.resolve());
    });

    it("should call sns api setFollowees with followee removed from list", async () => {
      const neuron: SnsGovernanceDid.Neuron = {
        ...mockSnsNeuron,
        followees: [[functionId, { followees: [followee1, followee2] }]],
      };
      await services.removeFollowee({
        rootCanisterId,
        neuron,
        functionId,
        followee: followee1,
      });

      expect(setFolloweesSpy).toBeCalledWith({
        neuronId: fromNullable(neuron.id),
        identity: mockIdentity,
        rootCanisterId,
        followees: [followee2],
        functionId,
      });
    });

    it("should call sns api setFollowees with empty list if followee is the last followee", async () => {
      const neuron: SnsGovernanceDid.Neuron = {
        ...mockSnsNeuron,
        followees: [[functionId, { followees: [followee1] }]],
      };
      await services.removeFollowee({
        rootCanisterId,
        neuron,
        functionId,
        followee: followee1,
      });

      expect(setFolloweesSpy).toBeCalledWith({
        neuronId: fromNullable(neuron.id),
        identity: mockIdentity,
        rootCanisterId,
        followees: [],
        functionId,
      });
    });

    it("should not call sns api setFollowees when followee is not in the list", async () => {
      vi.spyOn(governanceApi, "querySnsNeuron").mockResolvedValue(
        mockSnsNeuron
      );
      expect(get(toastsStore)).toEqual([]);
      const neuron: SnsGovernanceDid.Neuron = {
        ...mockSnsNeuron,
        followees: [[functionId, { followees: [followee2] }]],
      };
      await services.removeFollowee({
        rootCanisterId,
        neuron,
        functionId,
        followee: followee1,
      });

      expect(setFolloweesSpy).not.toBeCalled();
      expect(get(toastsStore)).toMatchObject([
        {
          level: "error",
          text: "Sorry, you can't unfollow neuron $neuronId because you are not following it.",
        },
      ]);
    });
  });

  describe("removeNsFunctionFollowees ", () => {
    let setFolloweesSpy;

    const followee1: SnsGovernanceDid.NeuronId = {
      id: arrayOfNumberToUint8Array([1, 2, 3]),
    };
    const followee2: SnsGovernanceDid.NeuronId = {
      id: arrayOfNumberToUint8Array([1, 2, 4]),
    };
    const rootCanisterId = mockPrincipal;
    const functionId = 0n;

    beforeEach(() => {
      setFolloweesSpy = vi
        .spyOn(governanceApi, "setFollowees")
        .mockImplementation(() => Promise.resolve());
    });

    it("should call sns api setFollowees with empty followee list to remove them all", async () => {
      const neuron: SnsGovernanceDid.Neuron = {
        ...mockSnsNeuron,
        followees: [[functionId, { followees: [followee1, followee2] }]],
      };

      const { success } = await services.removeNsFunctionFollowees({
        rootCanisterId,
        neuron,
        functionId,
      });

      expect(success).toBe(true);
      expect(setFolloweesSpy).toBeCalledTimes(1);
      expect(setFolloweesSpy).toBeCalledWith({
        neuronId: fromNullable(neuron.id),
        identity: mockIdentity,
        rootCanisterId,
        followees: [],
        functionId,
      });
    });

    it("should handle errors", async () => {
      const testError = new Error("Test Error");
      setFolloweesSpy = vi
        .spyOn(governanceApi, "setFollowees")
        .mockImplementation(() => Promise.reject(testError));
      const neuron: SnsGovernanceDid.Neuron = {
        ...mockSnsNeuron,
        followees: [[functionId, { followees: [followee1, followee2] }]],
      };

      expect(get(toastsStore)).toMatchObject([]);
      const { success } = await services.removeNsFunctionFollowees({
        rootCanisterId,
        neuron,
        functionId,
      });

      expect(setFolloweesSpy).toBeCalledTimes(1);
      expect(success).toBe(false);
      expect(get(toastsStore)).toMatchObject([
        {
          level: "error",
          text: "There was an error while unfollowing the neuron.",
        },
      ]);
    });
  });

  describe("stakeMaturity", () => {
    it("should call api.stakeMaturity", async () => {
      const neuronId = mockSnsNeuron.id[0] as SnsGovernanceDid.NeuronId;
      const identity = mockIdentity;
      const rootCanisterId = mockPrincipal;
      const percentageToStake = 60;

      const spyOnStakeMaturity = vi
        .spyOn(governanceApi, "stakeMaturity")
        .mockImplementation(() => Promise.resolve());

      const { success } = await stakeMaturity({
        neuronId,
        rootCanisterId,
        percentageToStake,
      });

      expect(success).toBeTruthy();

      expect(spyOnStakeMaturity).toBeCalledWith({
        neuronId,
        rootCanisterId,
        percentageToStake,
        identity,
      });
    });
  });

  describe("toggleAutoStakeMaturity", () => {
    let spyOnStakeMaturity;

    const testToggle = async ({
      neuron,
      neuronId,
      rootCanisterId,
      identity,
      autoStake,
    }) => {
      const { success } = await toggleAutoStakeMaturity({
        neuron,
        neuronId,
        rootCanisterId,
      });

      expect(success).toBeTruthy();

      expect(spyOnStakeMaturity).toBeCalledWith({
        neuronId,
        rootCanisterId,
        identity,
        autoStake,
      });
    };

    const neuronId = mockSnsNeuron.id[0] as SnsGovernanceDid.NeuronId;
    const identity = mockIdentity;
    const rootCanisterId = mockPrincipal;

    beforeEach(() => {
      spyOnStakeMaturity = vi
        .spyOn(governanceApi, "autoStakeMaturity")
        .mockImplementation(() => Promise.resolve());
    });

    it("should call api.autoStakeMaturity with true for the first toggle", async () => {
      const neuron = {
        ...mockSnsNeuron,
        auto_stake_maturity: [] as [] | [boolean],
      };

      await testToggle({
        neuronId,
        neuron,
        identity,
        rootCanisterId,
        autoStake: true,
      });
    });

    it("should call api.autoStakeMaturity with false", async () => {
      const neuron = {
        ...mockSnsNeuron,
        auto_stake_maturity: [true] as [] | [boolean],
      };

      await testToggle({
        neuronId,
        neuron,
        identity,
        rootCanisterId,
        autoStake: false,
      });
    });

    it("should call api.autoStakeMaturity with true", async () => {
      const neuron = {
        ...mockSnsNeuron,
        auto_stake_maturity: [false] as [] | [boolean],
      };

      await testToggle({
        neuronId,
        neuron,
        identity,
        rootCanisterId,
        autoStake: true,
      });
    });
  });

  describe("splitNeuron", () => {
    const transactionFee = 100n;

    beforeEach(() => {
      vi.spyOn(snsNeuronsStore, "subscribe").mockImplementation(
        buildMockSnsNeuronsStoreSubscribe({
          rootCanisterId: mockPrincipal,
          neurons: [mockSnsNeuron],
        })
      );
      vi.spyOn(snsTokenSymbolSelectedStore, "subscribe").mockImplementation(
        mockTokenStore
      );

      setSnsProjects([
        {
          rootCanisterId: mockPrincipal,
          tokenMetadata: { ...mockSnsToken, fee: transactionFee },
        },
      ]);
    });

    it("should call api.addNeuronPermissions", async () => {
      const spySplitNeuron = vi
        .spyOn(governanceApi, "splitNeuron")
        .mockImplementation(() => Promise.resolve());
      const spyQuery = vi
        .spyOn(governanceApi, "querySnsNeurons")
        .mockImplementation(() => Promise.resolve([mockSnsNeuron]));

      const amount = 10;

      const neuronMinimumStake = 1_000n;
      const { success } = await splitNeuron({
        neuronId: mockSnsNeuron.id[0] as SnsGovernanceDid.NeuronId,
        rootCanisterId: mockPrincipal,
        amount,
        neuronMinimumStake,
      });
      expect(success).toBeTruthy();
      expect(spyQuery).toBeCalled();
      expect(spySplitNeuron).toBeCalledWith({
        neuronId: mockSnsNeuron.id[0] as SnsGovernanceDid.NeuronId,
        identity: mockIdentity,
        rootCanisterId: mockPrincipal,
        amount: numberToUlps({ amount, token: mockSnsToken }) + transactionFee,
        memo: 0n,
      });
    });

    it("should display error if not enough amount", async () => {
      const spySplitNeuron = vi
        .spyOn(governanceApi, "splitNeuron")
        .mockImplementation(() => Promise.resolve())
        .mockReset();
      const amount = 0.00001;
      const neuronMinimumStake = 2_000n;
      expect(get(toastsStore)).toEqual([]);
      const { success } = await splitNeuron({
        neuronId: mockSnsNeuron.id[0] as SnsGovernanceDid.NeuronId,
        rootCanisterId: mockPrincipal,
        amount,
        neuronMinimumStake,
      });

      expect(get(toastsStore)).toMatchObject([
        {
          level: "error",
          text: "Sorry, the amount is too small. You need a minimum of 0.00002 TST to stake.",
        },
      ]);
      expect(success).toBe(false);
      expect(spySplitNeuron).not.toBeCalled();
    });
  });
});

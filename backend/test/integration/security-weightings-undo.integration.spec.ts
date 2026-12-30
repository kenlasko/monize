import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import {
  ActionHistoryService,
  settlePendingHistoryWrites,
} from "@/action-history/action-history.service";
import { withUserContext } from "@/common/db/with-context";
import { Security } from "@/securities/entities/security.entity";
import { SecuritiesModule } from "@/securities/securities.module";
import { SecuritiesService } from "@/securities/securities.service";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";

/**
 * Issue #3436: undo and redo put a security's allocation splits back with it.
 * Run against PostgreSQL because the re-insert is raw SQL: an array bound to a
 * JSONB column the wrong way is refused only by the database.
 */
describe("Undo of a security's allocation splits (integration)", () => {
  jest.setTimeout(60000);

  const assetWeightings = [{ name: "Fixed Income", weight: 1 }];
  const countryWeightings = [{ name: "Canada", weight: 0.75 }];
  const sectorWeightings = [{ sector: "Technology", weight: 0.5 }];

  let module: TestingModule;
  let db: DataSource;
  let securities: SecuritiesService;
  let history: ActionHistoryService;
  let userId: string;
  let securityId: string;

  const asUser = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);
  const stored = () => db.manager.findOneBy(Security, { id: securityId });
  const undo = async () => {
    await settlePendingHistoryWrites();
    await asUser(() => history.undo(userId));
  };
  const redo = () => asUser(() => history.redo(userId));

  beforeAll(async () => {
    module = await createIntegrationModule([SecuritiesModule]);
    db = module.get(DataSource);
    securities = module.get(SecuritiesService);
    history = module.get(ActionHistoryService, { strict: false });
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(db, ["action_history", "securities", "users"]);
    userId = (await createTestUserDirect(db)).id;
    securityId = (
      await asUser(() =>
        securities.create(userId, {
          symbol: "GIC1",
          name: "Five year GIC",
          securityType: "GIC",
          currencyCode: "USD",
          skipPriceUpdates: true,
          assetWeightings,
          countryWeightings,
        }),
      )
    ).id;
    await settlePendingHistoryWrites();
  });

  it("undo of a type change restores the asset class it cleared, and redo clears it again", async () => {
    await asUser(() =>
      securities.update(userId, securityId, { securityType: "STOCK" }),
    );
    expect((await stored())?.assetWeightings).toBeNull();

    await undo();
    expect(await stored()).toMatchObject({
      securityType: "GIC",
      assetWeightings,
    });

    await redo();
    expect(await stored()).toMatchObject({
      securityType: "STOCK",
      assetWeightings: null,
    });
  });

  it("undo of a rename does not bring back an asset class removed since", async () => {
    await asUser(() =>
      securities.update(userId, securityId, { name: "Renamed" }),
    );
    await settlePendingHistoryWrites();
    // As deleteAssetOption does: a change no history entry records.
    await db.manager.update(Security, securityId, { assetWeightings: null });

    await undo();
    expect(await stored()).toMatchObject({
      name: "Five year GIC",
      assetWeightings: null,
      countryWeightings,
    });
  });

  describe("a split filled without a history entry", () => {
    const retype = async (securityType: string) => {
      await asUser(() =>
        securities.update(userId, securityId, { securityType }),
      );
      await settlePendingHistoryWrites();
    };
    // As fillEtfBreakdowns does once the security is an ETF.
    const fill = () =>
      db.manager.update(Security, securityId, { assetWeightings });

    it("undo back to a type that takes no split clears it", async () => {
      await retype("STOCK");
      await retype("ETF");
      await fill();

      await undo();
      expect(await stored()).toMatchObject({
        securityType: "STOCK",
        assetWeightings: null,
      });
    });

    it("redo to a type that takes no split clears it", async () => {
      await db.manager.update(Security, securityId, {
        securityType: "ETF",
        assetWeightings: null,
      });
      await retype("STOCK");
      await undo();
      await fill();

      await redo();
      expect(await stored()).toMatchObject({
        securityType: "STOCK",
        assetWeightings: null,
      });
    });
  });

  it("redo of an undone create keeps the splits", async () => {
    await undo();
    expect(await stored()).toBeNull();

    await redo();
    expect(await stored()).toMatchObject({
      assetWeightings,
      countryWeightings,
    });
  });

  it("undo of a delete keeps the splits, the provider's sector split included", async () => {
    await db.manager.update(Security, securityId, { sectorWeightings });
    await asUser(() => securities.remove(userId, securityId));

    await undo();
    expect(await stored()).toMatchObject({
      assetWeightings,
      countryWeightings,
      sectorWeightings,
    });
  });
});

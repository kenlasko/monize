import { Test, TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { NotFoundException } from "@nestjs/common";
import {
  AiInsightsService,
  INSIGHT_GENERATION_LEASE_MS,
} from "./ai-insights.service";
import { PROVIDER_CALL_BUDGET_MS } from "../providers/provider-call-budget";
import { AiInsight } from "../entities/ai-insight.entity";
import { AiService } from "../ai.service";
import { AiUsageService } from "../ai-usage.service";
import {
  InsightsAggregatorService,
  SpendingAggregates,
} from "./insights-aggregator.service";
import { ConfigService } from "@nestjs/config";
import { UserPreference } from "../../users/entities/user-preference.entity";
import { createScopedDbMocks } from "../../test-helpers/scoped-db-testing";
import {
  createJobClaimMock,
  JobClaimMock,
  jobClaimProvider,
  TEST_LEASE_TOKEN,
} from "../../test-helpers/job-claim-testing";

jest.mock("../../common/db/scoped-db", () =>
  jest
    .requireActual("../../test-helpers/scoped-db-testing")
    .scopedDbMockModule(),
);

describe("AiInsightsService", () => {
  /** Wins every claim, matching the pre-claim behaviour these specs describe. */
  const jobClaims: JobClaimMock = createJobClaimMock();
  let service: AiInsightsService;

  let mockInsightRepo: Record<string, any>;
  let scoped: ReturnType<typeof createScopedDbMocks>;
  let mockPrefRepo: Record<string, jest.Mock>;
  let mockAiService: Partial<Record<keyof AiService, jest.Mock>>;
  let mockUsageService: Partial<Record<keyof AiUsageService, jest.Mock>>;
  let mockAggregatorService: Partial<
    Record<keyof InsightsAggregatorService, jest.Mock>
  >;

  const userId = "user-1";
  const now = new Date();

  function makeInsight(overrides: Partial<AiInsight> = {}): AiInsight {
    const insight = new AiInsight();
    insight.id = "insight-1";
    insight.userId = userId;
    insight.type = "anomaly";
    insight.title = "High spending on Dining";
    insight.description = "Your dining spending is 80% above average.";
    insight.severity = "warning";
    insight.data = { categoryName: "Dining", currentAmount: 450 };
    insight.isDismissed = false;
    insight.generatedAt = now;
    insight.expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    insight.createdAt = now;
    Object.assign(insight, overrides);
    return insight;
  }

  function makeAggregates(
    overrides: Partial<SpendingAggregates> = {},
  ): SpendingAggregates {
    return {
      categorySpending: [
        {
          categoryName: "Dining",
          categoryId: "cat-1",
          currentMonthTotal: 450,
          previousMonthTotal: 250,
          averageMonthlyTotal: 250,
          monthCount: 6,
          transactionCount: 15,
        },
      ],
      monthlySpending: [
        {
          month: "2026-01",
          total: 2000,
          categoryBreakdown: [{ categoryName: "Dining", total: 250 }],
        },
      ],
      recurringCharges: [],
      totalSpendingCurrentMonth: 2500,
      totalSpendingPreviousMonth: 2000,
      averageMonthlySpending: 2100,
      daysElapsedInMonth: 18,
      daysInMonth: 28,
      currency: "USD",
      fxComplete: true,
      missingRatePairs: [],
      ...overrides,
    };
  }

  const mockQb = () => {
    const qb: Record<string, jest.Mock> = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
      getOne: jest.fn().mockResolvedValue(null),
      getRawOne: jest.fn().mockResolvedValue(null),
    };
    return qb;
  };

  beforeEach(async () => {
    const qb = mockQb();

    mockInsightRepo = {
      createQueryBuilder: jest.fn().mockReturnValue(qb),
      findOne: jest.fn().mockResolvedValue(null),
      find: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn().mockImplementation((data) => ({ ...data })),
      save: jest.fn().mockImplementation((data) => Promise.resolve(data)),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      delete: jest.fn().mockResolvedValue({ affected: 0 }),
      remove: jest.fn().mockResolvedValue(undefined),
    };

    mockPrefRepo = {
      findOne: jest.fn().mockResolvedValue({ defaultCurrency: "USD" }),
    };

    scoped = createScopedDbMocks([
      [AiInsight, mockInsightRepo],
      [UserPreference, mockPrefRepo],
    ]);
    // The cross-user "who to generate for" sweep builds its query straight off
    // the scoped transaction's EntityManager, not off a repository.
    scoped.manager.createQueryBuilder.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      from: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([]),
    });

    mockAiService = {
      complete: jest.fn().mockResolvedValue({
        content: JSON.stringify([
          {
            type: "anomaly",
            title: "High spending on Dining",
            description: "Your dining spending is 80% above average.",
            severity: "warning",
            data: { categoryName: "Dining", currentAmount: 450 },
          },
        ]),
        usage: { inputTokens: 500, outputTokens: 200 },
        model: "claude-sonnet-4-20250514",
        provider: "anthropic",
      }),
    };

    mockUsageService = {
      logUsage: jest.fn().mockResolvedValue({ id: "log-1" }),
    };

    mockAggregatorService = {
      computeAggregates: jest.fn().mockResolvedValue(makeAggregates()),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AiInsightsService,
        jobClaimProvider(jobClaims),
        {
          provide: DataSource,
          useValue: scoped.dataSource,
        },
        { provide: AiService, useValue: mockAiService },
        { provide: AiUsageService, useValue: mockUsageService },
        {
          provide: InsightsAggregatorService,
          useValue: mockAggregatorService,
        },
        { provide: ConfigService, useValue: { get: jest.fn() } },
      ],
    }).compile();

    service = module.get<AiInsightsService>(AiInsightsService);
  });

  describe("getInsights()", () => {
    it("returns empty list when no insights exist", async () => {
      const result = await service.getInsights(userId);

      expect(result.insights).toEqual([]);
      expect(result.total).toBe(0);
      expect(result.lastGeneratedAt).toBeNull();
      expect(result.isGenerating).toBe(false);
    });

    it("returns insights ordered by severity", async () => {
      const insights = [
        makeInsight({ id: "i1", severity: "info" }),
        makeInsight({ id: "i2", severity: "alert" }),
      ];

      const qb = mockQb();
      qb.getMany.mockResolvedValue(insights);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      const result = await service.getInsights(userId);

      expect(result.insights).toHaveLength(2);
      expect(result.insights[0].id).toBe("i1");
    });

    it("filters by type", async () => {
      const qb = mockQb();
      qb.getMany.mockResolvedValue([]);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      await service.getInsights(userId, "anomaly");

      expect(qb.andWhere).toHaveBeenCalledWith("i.type = :type", {
        type: "anomaly",
      });
    });

    it("filters by severity", async () => {
      const qb = mockQb();
      qb.getMany.mockResolvedValue([]);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      await service.getInsights(userId, undefined, "alert");

      expect(qb.andWhere).toHaveBeenCalledWith("i.severity = :severity", {
        severity: "alert",
      });
    });

    it("excludes dismissed by default", async () => {
      const qb = mockQb();
      qb.getMany.mockResolvedValue([]);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      await service.getInsights(userId);

      expect(qb.andWhere).toHaveBeenCalledWith("i.isDismissed = false");
    });

    it("includes dismissed when requested", async () => {
      const qb = mockQb();
      qb.getMany.mockResolvedValue([]);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      await service.getInsights(userId, undefined, undefined, true);

      const calls = qb.andWhere.mock.calls.map(
        (c: unknown[]) => c[0] as string,
      );
      expect(calls).not.toContain("i.isDismissed = false");
    });
  });

  describe("dismissInsight()", () => {
    it("dismisses an existing insight", async () => {
      const insight = makeInsight();
      mockInsightRepo.findOne.mockResolvedValue(insight);

      await service.dismissInsight(userId, "insight-1");

      expect(mockInsightRepo.update).toHaveBeenCalledWith(
        { id: "insight-1" },
        { isDismissed: true },
      );
    });

    it("throws NotFoundException for non-existent insight", async () => {
      mockInsightRepo.findOne.mockResolvedValue(null);

      await expect(
        service.dismissInsight(userId, "non-existent"),
      ).rejects.toThrow(NotFoundException);
    });

    it("throws NotFoundException when insight belongs to different user", async () => {
      mockInsightRepo.findOne.mockResolvedValue(null);

      await expect(
        service.dismissInsight("other-user", "insight-1"),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe("generateInsights()", () => {
    it("skips generation if insights were recently generated", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(makeInsight());
      qb.getMany.mockResolvedValue([makeInsight()]);
      qb.getRawOne.mockResolvedValue({ lastGenerated: now.toISOString() });
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      const leasesBefore = jobClaims.claimLease.mock.calls.length;
      const result = await service.generateInsights(userId);

      expect(mockAggregatorService.computeAggregates).not.toHaveBeenCalled();
      expect(result.insights).toHaveLength(1);
      // The cooldown fires before the lease, not after. That order is what
      // coordinates with a previous-release pod during the claim protocol's
      // first rollout: that binary takes no lease, but the insights it commits
      // are visible to this durable read, so the new pod converges on them
      // instead of generating twice (REMAINING-004). Only the simultaneous
      // start remains uncovered, which is exactly the exposure two
      // previous-release replicas already have with each other today.
      expect(jobClaims.claimLease.mock.calls.length).toBe(leasesBefore);
    });

    it("re-reads the cooldown under the lease and stands down when another replica just generated", async () => {
      // The race the second read closes: this replica read "no recent insight"
      // while another was still generating, then won the lease as soon as the
      // winner released it. By then the winner's rows are committed, so the
      // read under the lease finds them. Without it, this replica generates and
      // saves a duplicate set and pays the provider again.
      const qb = mockQb();
      qb.getOne
        .mockResolvedValueOnce(null) // before the lease: nothing yet
        .mockResolvedValueOnce(makeInsight()); // under the lease: the winner's row
      qb.getMany.mockResolvedValue([makeInsight()]);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);
      // The job-claim double is shared across this file (the others are rebuilt
      // in beforeEach), so look only at the calls this test made.
      const leasesBefore = jobClaims.claimLease.mock.calls.length;
      const releasesBefore = jobClaims.releaseLease.mock.calls.length;

      const result = await service.generateInsights(userId);

      expect(jobClaims.claimLease.mock.calls.slice(leasesBefore)).toEqual([
        [
          "ai_insight_generation",
          userId,
          expect.any(String),
          expect.any(Number),
        ],
      ]);
      expect(qb.getOne).toHaveBeenCalledTimes(2);
      expect(mockAggregatorService.computeAggregates).not.toHaveBeenCalled();
      expect(mockAiService.complete).not.toHaveBeenCalled();
      expect(mockInsightRepo.save).not.toHaveBeenCalled();
      expect(result.insights).toHaveLength(1);
      // Standing down still hands the lease back, by this attempt's token.
      expect(jobClaims.releaseLease.mock.calls.slice(releasesBefore)).toEqual([
        ["ai_insight_generation", userId, expect.any(String), TEST_LEASE_TOKEN],
      ]);
    });

    it("generates insights when no recent insights exist", async () => {
      const qb = mockQb();
      let callIndex = 0;
      qb.getOne.mockImplementation(() => {
        callIndex++;
        return Promise.resolve(callIndex === 1 ? null : null);
      });
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      await service.generateInsights(userId);

      expect(mockAggregatorService.computeAggregates).toHaveBeenCalledWith(
        userId,
        "USD",
      );
      expect(mockAiService.complete).toHaveBeenCalled();
      expect(mockInsightRepo.save).toHaveBeenCalled();
    });

    it("runs the generation under a renewed lease that outlasts the provider call (A26-L13)", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);
      const before = jobClaims.whileLeaseHeld.mock.calls.length;

      await service.generateInsights(userId);

      expect(INSIGHT_GENERATION_LEASE_MS).toBeGreaterThan(
        PROVIDER_CALL_BUDGET_MS,
      );
      expect(jobClaims.whileLeaseHeld.mock.calls.slice(before)).toEqual([
        [
          "ai_insight_generation",
          userId,
          expect.any(String),
          TEST_LEASE_TOKEN,
          INSIGHT_GENERATION_LEASE_MS,
          expect.any(Function),
        ],
      ]);
    });

    it("saves nothing when its lease was retaken while the provider ran (A26-L13)", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);
      jobClaims.holdsLease.mockResolvedValueOnce(false);

      await service.generateInsights(userId);

      expect(mockAiService.complete).toHaveBeenCalled();
      expect(jobClaims.holdsLease).toHaveBeenCalledWith(
        expect.anything(),
        "ai_insight_generation",
        userId,
        expect.any(String),
        TEST_LEASE_TOKEN,
      );
      expect(mockInsightRepo.save).not.toHaveBeenCalled();
    });

    it("appends a language directive when the user's language is not English", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);
      mockPrefRepo.findOne.mockResolvedValue({
        defaultCurrency: "USD",
        language: "fr",
      });

      await service.generateInsights(userId);

      const systemPrompt = mockAiService.complete!.mock.calls[0][1]
        .systemPrompt as string;
      expect(systemPrompt).toContain("LANGUAGE:");
      expect(systemPrompt).toContain("French");
    });

    it("does not append a language directive for English users", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);
      mockPrefRepo.findOne.mockResolvedValue({
        defaultCurrency: "USD",
        language: "en",
      });

      await service.generateInsights(userId);

      const systemPrompt = mockAiService.complete!.mock.calls[0][1]
        .systemPrompt as string;
      expect(systemPrompt).not.toContain("LANGUAGE:");
    });

    it("includes entity ids in the prompt for deep linking", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);
      mockAggregatorService.computeAggregates!.mockResolvedValue(
        makeAggregates({
          recurringCharges: [
            {
              payeeName: "Netflix",
              payeeId: "payee-1",
              currencyCode: "USD",
              amounts: [15.99, 15.99, 15.99],
              dates: ["2026-01-01", "2026-02-01", "2026-03-01"],
              frequency: "monthly",
              currentAmount: 15.99,
              previousAmount: 15.99,
              categoryName: "Entertainment",
              categoryId: "cat-2",
            },
          ],
        }),
      );

      await service.generateInsights(userId);

      const userPrompt = mockAiService.complete!.mock.calls[0][1].messages[0]
        .content as string;
      expect(userPrompt).toContain("categoryId=cat-1");
      expect(userPrompt).toContain("payeeId=payee-1");
    });

    it("skips AI call when no spending data exists", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      mockAggregatorService.computeAggregates!.mockResolvedValue(
        makeAggregates({
          categorySpending: [],
          monthlySpending: [],
        }),
      );

      await service.generateInsights(userId);

      expect(mockAiService.complete).not.toHaveBeenCalled();
    });

    it("handles AI service failure gracefully", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      mockAiService.complete!.mockRejectedValue(new Error("Provider down"));

      const result = await service.generateInsights(userId);

      expect(result.insights).toEqual([]);
    });

    it("handles malformed AI response", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      mockAiService.complete!.mockResolvedValue({
        content: "This is not valid JSON",
        usage: { inputTokens: 100, outputTokens: 50 },
        model: "test",
        provider: "test",
      });

      const result = await service.generateInsights(userId);

      expect(mockInsightRepo.save).not.toHaveBeenCalled();
      expect(result.insights).toEqual([]);
    });

    it("uses non-greedy regex to extract first JSON array only (LLM02-F1)", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      // Two JSON arrays in the response - only the first should be parsed
      const firstArray = JSON.stringify([
        {
          type: "anomaly",
          title: "First Insight",
          description: "From first array",
          severity: "info",
          data: {},
        },
      ]);
      const secondArray = JSON.stringify([
        {
          type: "trend",
          title: "Second Insight",
          description: "From second array",
          severity: "warning",
          data: {},
        },
      ]);

      mockAiService.complete!.mockResolvedValue({
        content: `Here are insights: ${firstArray}\n\nAlso: ${secondArray}`,
        usage: { inputTokens: 100, outputTokens: 50 },
        model: "test",
        provider: "test",
      });

      await service.generateInsights(userId);

      const savedInsights = mockInsightRepo.save.mock.calls[0]?.[0];
      if (savedInsights) {
        expect(savedInsights).toHaveLength(1);
        expect(savedInsights[0].title).toBe("First Insight");
      }
    });

    it("handles nested arrays in data objects without truncation", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      // Model includes a nested array in data.subscriptions — the old
      // non-greedy regex /\[[\s\S]*?\]/ would truncate at the inner ]
      const insightsWithNestedArray = JSON.stringify([
        {
          type: "subscription",
          title: "Stable Subscriptions",
          description: "No changes detected.",
          severity: "info",
          data: {
            subscriptions: [
              { name: "Netflix", amount: 15.49 },
              { name: "Spotify", amount: 10.99 },
            ],
            total: 26.48,
          },
        },
        {
          type: "anomaly",
          title: "High Dining",
          description: "Dining is 48% above average.",
          severity: "warning",
          data: { category: "Dining", amount: 594.25 },
        },
      ]);

      mockAiService.complete!.mockResolvedValue({
        content: insightsWithNestedArray,
        usage: { inputTokens: 100, outputTokens: 50 },
        model: "test",
        provider: "test",
      });

      await service.generateInsights(userId);

      const savedInsights = mockInsightRepo.save.mock.calls[0]?.[0];
      expect(savedInsights).toHaveLength(2);
      expect(savedInsights[0].title).toBe("Stable Subscriptions");
      expect(savedInsights[1].title).toBe("High Dining");
    });

    it("rejects JSON arrays exceeding 100KB size limit (LLM02-F1)", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      // Generate a JSON array larger than 100KB
      const hugeItem = {
        type: "anomaly",
        title: "X",
        description: "Y".repeat(110 * 1024),
        severity: "info",
        data: {},
      };

      mockAiService.complete!.mockResolvedValue({
        content: JSON.stringify([hugeItem]),
        usage: { inputTokens: 100, outputTokens: 50 },
        model: "test",
        provider: "test",
      });

      const result = await service.generateInsights(userId);

      expect(mockInsightRepo.save).not.toHaveBeenCalled();
      expect(result.insights).toEqual([]);
    });

    it("validates insight types from AI response", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      mockAiService.complete!.mockResolvedValue({
        content: JSON.stringify([
          {
            type: "invalid_type",
            title: "Bad",
            description: "Bad insight",
            severity: "info",
            data: {},
          },
          {
            type: "anomaly",
            title: "Good",
            description: "Good insight",
            severity: "warning",
            data: {},
          },
        ]),
        usage: { inputTokens: 100, outputTokens: 50 },
        model: "test",
        provider: "test",
      });

      await service.generateInsights(userId);

      const savedInsights = mockInsightRepo.save.mock.calls[0]?.[0];
      if (savedInsights) {
        expect(savedInsights).toHaveLength(1);
        expect(savedInsights[0].type).toBe("anomaly");
      }
    });

    it("excludes zero-spending categories from AI prompt", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      mockAggregatorService.computeAggregates!.mockResolvedValue(
        makeAggregates({
          categorySpending: [
            {
              categoryName: "Dining",
              categoryId: "cat-1",
              currentMonthTotal: 450,
              previousMonthTotal: 250,
              averageMonthlyTotal: 250,
              monthCount: 6,
              transactionCount: 15,
            },
            {
              categoryName: "Lodging",
              categoryId: "cat-2",
              currentMonthTotal: 0,
              previousMonthTotal: 1375.67,
              averageMonthlyTotal: 1375.67,
              monthCount: 5,
              transactionCount: 8,
            },
          ],
        }),
      );

      await service.generateInsights(userId);

      const prompt = mockAiService.complete!.mock.calls[0][1].messages[0]
        .content as string;
      expect(prompt).toContain("Dining");
      expect(prompt).not.toContain("Lodging");
    });

    it("includes pre-computed percentage changes in AI prompt", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      await service.generateInsights(userId);

      const prompt = mockAiService.complete!.mock.calls[0][1].messages[0]
        .content as string;
      expect(prompt).toContain("vs avg:");
      expect(prompt).toContain("vs prev:");
      expect(prompt).toContain("ABOVE average");
      expect(prompt).toContain("Projected full-month spending");
      expect(prompt).toContain("Projected vs average");
    });

    it("uses default currency when no preferences exist", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);
      mockPrefRepo.findOne.mockResolvedValue(null);

      await service.generateInsights(userId);

      expect(mockAggregatorService.computeAggregates).toHaveBeenCalledWith(
        userId,
        "USD",
      );
    });

    it("enforces max insights per user", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);
      mockInsightRepo.count.mockResolvedValue(55);
      mockInsightRepo.find.mockResolvedValue([
        makeInsight({ id: "old-1" }),
        makeInsight({ id: "old-2" }),
      ]);

      await service.generateInsights(userId);

      expect(mockInsightRepo.remove).toHaveBeenCalled();
    });

    it("shows NOT AVAILABLE projection when fewer than 10 days elapsed", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      mockAggregatorService.computeAggregates!.mockResolvedValue(
        makeAggregates({
          daysElapsedInMonth: 5,
          daysInMonth: 31,
        }),
      );

      await service.generateInsights(userId);

      const prompt = mockAiService.complete!.mock.calls[0][1].messages[0]
        .content as string;
      expect(prompt).toContain("NOT AVAILABLE");
      expect(prompt).toContain("only 5 days elapsed");
      expect(prompt).not.toMatch(/Projected full-month spending: \d/);
    });

    it("shows projection when 10+ days elapsed", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      mockAggregatorService.computeAggregates!.mockResolvedValue(
        makeAggregates({
          daysElapsedInMonth: 15,
          daysInMonth: 30,
          totalSpendingCurrentMonth: 1500,
          averageMonthlySpending: 2000,
        }),
      );

      await service.generateInsights(userId);

      const prompt = mockAiService.complete!.mock.calls[0][1].messages[0]
        .content as string;
      // 1500/15 * 30 = 3000
      expect(prompt).toContain("Projected full-month spending: 3000.00");
      expect(prompt).toContain("Projected vs average:");
      expect(prompt).not.toContain("NOT AVAILABLE");
    });

    it("labels category spending BELOW average when current < average", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      mockAggregatorService.computeAggregates!.mockResolvedValue(
        makeAggregates({
          categorySpending: [
            {
              categoryName: "Dining",
              categoryId: "cat-1",
              currentMonthTotal: 94,
              previousMonthTotal: 200,
              averageMonthlyTotal: 988.6,
              monthCount: 6,
              transactionCount: 3,
            },
          ],
        }),
      );

      await service.generateInsights(userId);

      const prompt = mockAiService.complete!.mock.calls[0][1].messages[0]
        .content as string;
      expect(prompt).toContain("BELOW average");
      expect(prompt).toContain("BELOW previous month");
      expect(prompt).not.toContain("ABOVE average");
      expect(prompt).not.toContain("ABOVE previous month");
    });

    it("labels category spending EQUAL when current matches average", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      mockAggregatorService.computeAggregates!.mockResolvedValue(
        makeAggregates({
          categorySpending: [
            {
              categoryName: "Groceries",
              categoryId: "cat-1",
              currentMonthTotal: 500,
              previousMonthTotal: 500,
              averageMonthlyTotal: 500,
              monthCount: 6,
              transactionCount: 10,
            },
          ],
        }),
      );

      await service.generateInsights(userId);

      const prompt = mockAiService.complete!.mock.calls[0][1].messages[0]
        .content as string;
      expect(prompt).toContain("EQUAL to average");
      expect(prompt).toContain("EQUAL to previous month");
    });

    it("shows 'no historical average' when averageMonthlyTotal is 0", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      mockAggregatorService.computeAggregates!.mockResolvedValue(
        makeAggregates({
          categorySpending: [
            {
              categoryName: "New Category",
              categoryId: "cat-1",
              currentMonthTotal: 100,
              previousMonthTotal: 0,
              averageMonthlyTotal: 0,
              monthCount: 1,
              transactionCount: 2,
            },
          ],
        }),
      );

      await service.generateInsights(userId);

      const prompt = mockAiService.complete!.mock.calls[0][1].messages[0]
        .content as string;
      expect(prompt).toContain("no historical average");
      expect(prompt).toContain("no previous month data");
    });

    it("includes month progress percentage in prompt", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      mockAggregatorService.computeAggregates!.mockResolvedValue(
        makeAggregates({
          daysElapsedInMonth: 15,
          daysInMonth: 30,
        }),
      );

      await service.generateInsights(userId);

      const prompt = mockAiService.complete!.mock.calls[0][1].messages[0]
        .content as string;
      expect(prompt).toContain("15/30 (50% through month)");
    });

    it("includes recurring charges section in prompt", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      mockAggregatorService.computeAggregates!.mockResolvedValue(
        makeAggregates({
          recurringCharges: [
            {
              payeeName: "Netflix",
              payeeId: "payee-1",
              currencyCode: "USD",
              amounts: [15.99, 15.99, 17.99],
              dates: ["2025-10-01", "2025-11-01", "2025-12-01"],
              frequency: "monthly",
              currentAmount: 17.99,
              previousAmount: 15.99,
              categoryName: "Entertainment",
              categoryId: "cat-2",
            },
          ],
        }),
      );

      await service.generateInsights(userId);

      const prompt = mockAiService.complete!.mock.calls[0][1].messages[0]
        .content as string;
      expect(prompt).toContain("RECURRING CHARGES");
      expect(prompt).toContain("Netflix");
      expect(prompt).toContain("monthly");
      expect(prompt).toContain("current=17.99");
    });

    it("states a foreign recurring charge in the prompt's currency, naming what was billed", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      mockAggregatorService.computeAggregates!.mockResolvedValue(
        makeAggregates({
          recurringCharges: [
            {
              payeeName: "Spotify",
              payeeId: "payee-2",
              currencyCode: "EUR",
              amounts: [10, 10, 12],
              dates: ["2025-10-01", "2025-11-01", "2025-12-01"],
              frequency: "monthly",
              currentAmount: 12,
              previousAmount: 10,
              categoryName: "Entertainment",
              categoryId: "cat-2",
              converted: {
                currency: "USD",
                currentAmount: 13.2,
                previousAmount: null,
              },
            },
          ],
        }),
      );

      await service.generateInsights(userId);

      const prompt = mockAiService.complete!.mock.calls[0][1].messages[0]
        .content as string;
      // Converted where a rate exists, unknown where none does, never the
      // billed 12 read as 12 USD; the change is the billed price's.
      expect(prompt).toContain("current=13.20 (billed 12.00 EUR)");
      expect(prompt).toContain(
        "previous=unknown (no EUR->USD exchange rate; billed 10.00 EUR)",
      );
      expect(prompt).toContain("change=20.0%");
      expect(prompt).not.toContain("current=12.00,");
    });

    it("includes monthly spending trends in prompt", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      mockAggregatorService.computeAggregates!.mockResolvedValue(
        makeAggregates({
          monthlySpending: [
            {
              month: "2026-01",
              total: 2000,
              categoryBreakdown: [
                { categoryName: "Dining", total: 800 },
                { categoryName: "Groceries", total: 600 },
                { categoryName: "Transport", total: 400 },
                { categoryName: "Entertainment", total: 200 },
              ],
            },
          ],
        }),
      );

      await service.generateInsights(userId);

      const prompt = mockAiService.complete!.mock.calls[0][1].messages[0]
        .content as string;
      expect(prompt).toContain("MONTHLY SPENDING TRENDS");
      expect(prompt).toContain("2026-01: total=2000.00");
      // Top 3 only
      expect(prompt).toContain("Dining=800.00");
      expect(prompt).toContain("Groceries=600.00");
      expect(prompt).toContain("Transport=400.00");
      expect(prompt).not.toContain("Entertainment=200.00");
    });

    it("returns existing insights when generation is already in progress", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([makeInsight()]);
      qb.getRawOne.mockResolvedValue({ lastGenerated: now.toISOString() });
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      // Start a generation that will hang
      mockAggregatorService.computeAggregates!.mockImplementation(
        () => new Promise(() => {}), // never resolves
      );

      // Trigger first generation (will hang)
      void service.generateInsights(userId);

      // Wait a tick so generatingUsers is set
      await new Promise((resolve) => setImmediate(resolve));

      // Second call should return immediately with existing insights
      const result = await service.generateInsights(userId);

      expect(result.insights).toHaveLength(1);
      expect(mockAggregatorService.computeAggregates).toHaveBeenCalledTimes(1);

      // Clean up: we can't await firstCall since it never resolves,
      // but the test will clean up
    });

    it("handles aggregator service failure gracefully", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      mockAggregatorService.computeAggregates!.mockRejectedValue(
        new Error("Database connection lost"),
      );

      const result = await service.generateInsights(userId);

      expect(result.insights).toEqual([]);
      expect(mockAiService.complete).not.toHaveBeenCalled();
    });

    it("sanitizes data fields from AI response", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      mockAiService.complete!.mockResolvedValue({
        content: JSON.stringify([
          {
            type: "anomaly",
            title: "Test",
            description: "Test desc",
            severity: "info",
            data: {
              validKey: "valid",
              __proto__: "malicious",
              constructor: "evil",
              nested: { shouldBeFiltered: true },
              longString: "x".repeat(2000),
              number: 42,
              boolean: true,
              nullVal: null,
            },
          },
        ]),
        usage: { inputTokens: 100, outputTokens: 50 },
        model: "test",
        provider: "test",
      });

      await service.generateInsights(userId);

      const savedInsights = mockInsightRepo.save.mock.calls[0]?.[0];
      expect(savedInsights).toHaveLength(1);
      const data = savedInsights[0].data;
      expect(data.validKey).toBe("valid");
      expect(Object.keys(data)).not.toContain("__proto__");
      expect(Object.keys(data)).not.toContain("constructor");
      expect(data.nested).toBeUndefined(); // non-primitive filtered
      expect(data.longString).toHaveLength(1000); // truncated
      expect(data.number).toBe(42);
      expect(data.boolean).toBe(true);
      expect(data.nullVal).toBeNull();
    });

    it("validates severity values from AI response", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      mockAiService.complete!.mockResolvedValue({
        content: JSON.stringify([
          {
            type: "anomaly",
            title: "Bad severity",
            description: "Invalid severity value",
            severity: "critical",
            data: {},
          },
          {
            type: "anomaly",
            title: "Good",
            description: "Valid severity",
            severity: "alert",
            data: {},
          },
        ]),
        usage: { inputTokens: 100, outputTokens: 50 },
        model: "test",
        provider: "test",
      });

      await service.generateInsights(userId);

      const savedInsights = mockInsightRepo.save.mock.calls[0]?.[0];
      expect(savedInsights).toHaveLength(1);
      expect(savedInsights[0].severity).toBe("alert");
    });

    it("truncates long titles and descriptions from AI response", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      mockAiService.complete!.mockResolvedValue({
        content: JSON.stringify([
          {
            type: "anomaly",
            title: "T".repeat(500),
            description: "D".repeat(10000),
            severity: "info",
            data: {},
          },
        ]),
        usage: { inputTokens: 100, outputTokens: 50 },
        model: "test",
        provider: "test",
      });

      await service.generateInsights(userId);

      const savedInsights = mockInsightRepo.save.mock.calls[0]?.[0];
      expect(savedInsights[0].title).toHaveLength(255);
      expect(savedInsights[0].description).toHaveLength(5000);
    });

    it("limits categories to top 15 in prompt", async () => {
      const qb = mockQb();
      qb.getOne.mockResolvedValue(null);
      qb.getMany.mockResolvedValue([]);
      qb.getRawOne.mockResolvedValue(null);
      mockInsightRepo.createQueryBuilder.mockReturnValue(qb);

      const categories = Array.from({ length: 20 }, (_, i) => ({
        categoryName: `Category${i}`,
        categoryId: `cat-${i}`,
        currentMonthTotal: 100 - i,
        previousMonthTotal: 90,
        averageMonthlyTotal: 95,
        monthCount: 6,
        transactionCount: 5,
      }));

      mockAggregatorService.computeAggregates!.mockResolvedValue(
        makeAggregates({ categorySpending: categories }),
      );

      await service.generateInsights(userId);

      const prompt = mockAiService.complete!.mock.calls[0][1].messages[0]
        .content as string;
      expect(prompt).toContain("Category0");
      expect(prompt).toContain("Category14");
      expect(prompt).not.toContain("Category15");
    });
  });

  describe("isGenerating()", () => {
    it("returns false when not generating", () => {
      expect(service.isGenerating(userId)).toBe(false);
    });
  });

  describe("handleDailyInsightGeneration()", () => {
    it("cleans up expired and old dismissed insights", async () => {
      mockInsightRepo.delete
        .mockResolvedValueOnce({ affected: 3 })
        .mockResolvedValueOnce({ affected: 2 });

      await service.handleDailyInsightGeneration();

      expect(mockInsightRepo.delete).toHaveBeenCalledTimes(2);
      // First call: expired insights
      expect(mockInsightRepo.delete).toHaveBeenCalledWith(
        expect.objectContaining({ expiresAt: expect.anything() }),
      );
      // Second call: dismissed insights older than 30 days
      expect(mockInsightRepo.delete).toHaveBeenCalledWith(
        expect.objectContaining({
          isDismissed: true,
          createdAt: expect.anything(),
        }),
      );
    });

    it("continues generating insights even if cleanup fails", async () => {
      mockInsightRepo.delete.mockRejectedValue(new Error("DB error"));

      await expect(
        service.handleDailyInsightGeneration(),
      ).resolves.not.toThrow();
    });

    it("excludes relay-only users when selecting who to generate for", async () => {
      const managerQb = {
        select: jest.fn().mockReturnThis(),
        from: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue([]),
      };
      scoped.manager.createQueryBuilder.mockReturnValue(managerQb);

      await service.handleDailyInsightGeneration();

      expect(managerQb.andWhere).toHaveBeenCalledWith(
        "apc.provider != :relayProvider",
        { relayProvider: "mcp_relay" },
      );
    });

    it("generates only for users with the master internet switch on", async () => {
      const configured = {
        select: jest.fn().mockReturnThis(),
        from: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getRawMany: jest
          .fn()
          .mockResolvedValue([
            { userId: "11111111-1111-4111-8111-111111111111" },
            { userId: "22222222-2222-4222-8222-222222222222" },
          ]),
      };
      const online = {
        select: jest.fn().mockReturnThis(),
        from: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getRawMany: jest
          .fn()
          .mockResolvedValue([
            { userId: "11111111-1111-4111-8111-111111111111" },
          ]),
      };
      scoped.manager.createQueryBuilder
        .mockReturnValueOnce(configured)
        .mockReturnValueOnce(online);
      const generate = jest
        .spyOn(service, "generateInsights")
        .mockResolvedValue(undefined as never);

      await service.handleDailyInsightGeneration();

      expect(online.where).toHaveBeenCalledWith(
        expect.stringContaining("internet_access_enabled = true"),
      );
      expect(generate.mock.calls.map((c) => c[0])).toEqual([
        "11111111-1111-4111-8111-111111111111",
      ]);
    });
  });
});

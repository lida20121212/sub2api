package handler

import (
	"context"
	"errors"
	"math"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/Wei-Shaw/sub2api/internal/pkg/response"
	"github.com/Wei-Shaw/sub2api/internal/service"
	"github.com/gin-gonic/gin"
)

type publicPricingGroupReader interface {
	GetByID(context.Context, int64) (*service.Group, error)
}
type publicPricingScheduleReader interface {
	ResolveContextPricingSchedule(context.Context, *service.ModelPricingResolver, service.ContextPricingScheduleInput) (*service.ContextPricingSchedule, error)
}
type PublicPricingHandler struct {
	groups   publicPricingGroupReader
	billing  publicPricingScheduleReader
	resolver *service.ModelPricingResolver
	groupID  int64
	models   []string
}

// Explicit opt-in, fixed group/model allowlist. Client query parameters, login,
// account credentials and personal multipliers never select the published data.
func NewPublicPricingHandler(groups *service.GroupService, billing *service.BillingService, resolver *service.ModelPricingResolver) *PublicPricingHandler {
	groupID, models := publicPricingSelection(os.Getenv("PUBLIC_PRICING_GROUP_ID"), os.Getenv("PUBLIC_PRICING_MODELS"))
	return &PublicPricingHandler{groups: groups, billing: billing, resolver: resolver, groupID: groupID, models: models}
}

var publicPricingModelPattern = regexp.MustCompile(`^claude-[a-z0-9][a-z0-9._-]{0,100}$`)

func publicPricingSelection(group, modelList string) (int64, []string) {
	id, err := strconv.ParseInt(group, 10, 64)
	if err != nil || id < 1 {
		return 0, nil
	}
	var models []string
	seen := map[string]bool{}
	for _, part := range strings.Split(modelList, ",") {
		model := strings.TrimSpace(part)
		if !publicPricingModelPattern.MatchString(model) || seen[model] {
			return 0, nil
		}
		seen[model] = true
		models = append(models, model)
	}
	if len(models) < 1 || len(models) > 6 {
		return 0, nil
	}
	return id, models
}

type publicPriceTier struct {
	MinTokens     int      `json:"min_tokens"`
	MaxTokens     *int     `json:"max_tokens"`
	Input         *float64 `json:"input"`
	Output        *float64 `json:"output"`
	CacheWrite5m  *float64 `json:"cache_write_5m"`
	CacheWrite1h  *float64 `json:"cache_write_1h"`
	CacheWrite12h *float64 `json:"cache_write_12h"`
	CacheRead     *float64 `json:"cache_read"`
}
type publicPriceModel struct {
	RequestModel string            `json:"request_model"`
	Basis        string            `json:"basis"`
	Tiers        []publicPriceTier `json:"tiers"`
}
type publicPriceGroup struct {
	ID                        int64   `json:"id"`
	Name                      string  `json:"name"`
	Platform                  string  `json:"platform"`
	SubscriptionType          string  `json:"subscription_type"`
	RateMultiplier            float64 `json:"rate_multiplier"`
	LongContextPricingEnabled bool    `json:"long_context_pricing_enabled"`
}
type publicPriceCatalog struct {
	SchemaVersion int                `json:"schema_version"`
	CheckedAt     string             `json:"checked_at"`
	Currency      string             `json:"currency"`
	Unit          string             `json:"unit"`
	Group         publicPriceGroup   `json:"group"`
	Models        []publicPriceModel `json:"models"`
}

var errPublicPricingUnsupported = errors.New("unsupported public quote")

func publicPricePerMillion(value *float64, rate float64) (*float64, error) {
	if value == nil {
		return nil, nil
	}
	result := *value * rate * 1e6
	if math.IsNaN(result) || math.IsInf(result, 0) || result < 0 {
		return nil, errPublicPricingUnsupported
	}
	// The billing schedule is derived from cost differences. Round only the
	// floating-point probe noise, never multiply the group rate in the client.
	if *value > 0 && rate > 0 && result == 0 {
		return nil, errPublicPricingUnsupported
	}
	result, err := strconv.ParseFloat(strconv.FormatFloat(result, 'g', 12, 64), 64)
	if err != nil || math.IsInf(result, 0) || math.IsNaN(result) {
		return nil, errPublicPricingUnsupported
	}
	return &result, nil
}
func publicPricingModel(model string, schedule *service.ContextPricingSchedule, rate float64) (publicPriceModel, error) {
	out := publicPriceModel{RequestModel: model, Basis: "whole_request", Tiers: []publicPriceTier{}}
	if schedule == nil || schedule.Basis != service.ContextPricingBasisWholeRequest || schedule.TimePricing != nil || len(schedule.Tiers) == 0 {
		return out, errPublicPricingUnsupported
	}
	nextMin := 0
	for i, tier := range schedule.Tiers {
		if tier.MinTokens != nextMin || tier.Input == nil || tier.Output == nil {
			return out, errPublicPricingUnsupported
		}
		if tier.MaxTokens == nil {
			if i != len(schedule.Tiers)-1 {
				return out, errPublicPricingUnsupported
			}
		} else {
			if *tier.MaxTokens <= tier.MinTokens || i == len(schedule.Tiers)-1 {
				return out, errPublicPricingUnsupported
			}
			nextMin = *tier.MaxTokens
		}
		item := publicPriceTier{MinTokens: tier.MinTokens, MaxTokens: tier.MaxTokens}
		for _, pair := range []struct {
			from *float64
			to   **float64
		}{{tier.Input, &item.Input}, {tier.Output, &item.Output}, {tier.CacheWrite, &item.CacheWrite5m}, {tier.CacheWrite1h, &item.CacheWrite1h}, {tier.CacheWrite12h, &item.CacheWrite12h}, {tier.CacheRead, &item.CacheRead}} {
			value, err := publicPricePerMillion(pair.from, rate)
			if err != nil {
				return out, err
			}
			*pair.to = value
		}
		out.Tiers = append(out.Tiers, item)
	}
	return out, nil
}
func (h *PublicPricingHandler) catalog(ctx context.Context) (*publicPriceCatalog, error) {
	if h.groupID < 1 || len(h.models) == 0 || h.groups == nil || h.billing == nil {
		return nil, errPublicPricingUnsupported
	}
	group, err := h.groups.GetByID(ctx, h.groupID)
	if err != nil {
		return nil, err
	}
	if group == nil || group.Status != service.StatusActive || group.IsExclusive || group.SubscriptionType != "standard" || group.Platform != service.PlatformAnthropic || group.PeakRateEnabled || math.IsNaN(group.RateMultiplier) || math.IsInf(group.RateMultiplier, 0) || group.RateMultiplier < 0 {
		return nil, errPublicPricingUnsupported
	}
	out := &publicPriceCatalog{SchemaVersion: 1, CheckedAt: time.Now().UTC().Format(time.RFC3339), Currency: "USD", Unit: "per_million_tokens", Group: publicPriceGroup{ID: group.ID, Name: group.Name, Platform: group.Platform, SubscriptionType: group.SubscriptionType, RateMultiplier: group.RateMultiplier, LongContextPricingEnabled: group.LongContextPricingEnabled}, Models: []publicPriceModel{}}
	for _, model := range h.models {
		schedule, err := h.billing.ResolveContextPricingSchedule(ctx, h.resolver, service.ContextPricingScheduleInput{Model: model, Group: group, Platform: group.Platform})
		if err != nil {
			return nil, err
		}
		item, err := publicPricingModel(model, schedule, group.RateMultiplier)
		if err != nil {
			return nil, err
		}
		out.Models = append(out.Models, item)
	}
	return out, nil
}
func (h *PublicPricingHandler) Get(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	if c.Request.URL.RawQuery != "" {
		response.BadRequest(c, "Public pricing uses a fixed publication selection")
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 5*time.Second)
	defer cancel()
	catalog, err := h.catalog(ctx)
	if err != nil {
		response.Error(c, 503, "Verified public pricing is temporarily unavailable")
		return
	}
	// No authenticated state or user-specific pricing enters this response.
	c.Header("Cache-Control", "public, max-age=60")
	response.Success(c, catalog)
}

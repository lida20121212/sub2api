//go:build unit

package handler

import (
	"context"
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/Wei-Shaw/sub2api/internal/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func quoteNumber(n float64) *float64 { return &n }

type quoteGroupStub struct{ group *service.Group }

func (s quoteGroupStub) GetByID(_ context.Context, id int64) (*service.Group, error) {
	return s.group, nil
}

type quoteScheduleStub struct {
	schedule *service.ContextPricingSchedule
	calls    int
}

func (s *quoteScheduleStub) ResolveContextPricingSchedule(_ context.Context, _ *service.ModelPricingResolver, in service.ContextPricingScheduleInput) (*service.ContextPricingSchedule, error) {
	s.calls++
	if in.Group == nil || in.Group.ID != 2 || in.Platform != service.PlatformAnthropic {
		return nil, errPublicPricingUnsupported
	}
	return s.schedule, nil
}
func sampleQuoteSchedule() *service.ContextPricingSchedule {
	return &service.ContextPricingSchedule{Basis: service.ContextPricingBasisWholeRequest, Tiers: []service.ContextPricingTier{{MinTokens: 0, Input: quoteNumber(0.000003), Output: quoteNumber(0.000015), CacheRead: quoteNumber(0.0000003), CacheWrite: quoteNumber(0.00000375)}}}
}
func quoteRouter(h *PublicPricingHandler) *gin.Engine {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.GET("/quote", h.Get)
	return r
}
func TestPublicPricingExplicitSelection(t *testing.T) {
	id, models := publicPricingSelection("2", "claude-sonnet-5-5, claude-opus-5-5")
	require.Equal(t, int64(2), id)
	require.Equal(t, []string{"claude-sonnet-5-5", "claude-opus-5-5"}, models)
	for _, tc := range [][2]string{{"", "claude-a"}, {"-1", "claude-a"}, {"2", ""}, {"2", "claude-a,claude-a"}, {"2", "claude-a,<script>"}, {"2", "claude-a,claude-b,claude-c,claude-d,claude-e,claude-f,claude-g"}} {
		id, models = publicPricingSelection(tc[0], tc[1])
		require.Zero(t, id)
		require.Nil(t, models)
	}
}
func TestPublicPricingUsesBillingScheduleAndGroupMultiplierOnce(t *testing.T) {
	group := &service.Group{ID: 2, Name: "public", Description: "PRIVATE_DO_NOT_PUBLISH", Platform: service.PlatformAnthropic, SubscriptionType: "standard", Status: service.StatusActive, RateMultiplier: 1.4}
	source := &quoteScheduleStub{schedule: sampleQuoteSchedule()}
	h := &PublicPricingHandler{groups: quoteGroupStub{group}, billing: source, groupID: 2, models: []string{"claude-sonnet-5-5"}}
	req := httptest.NewRequest(http.MethodGet, "/quote", nil)
	req.Header.Set("Authorization", "Bearer never_used_by_public_quote")
	w := httptest.NewRecorder()
	quoteRouter(h).ServeHTTP(w, req)
	require.Equal(t, 200, w.Code)
	var payload struct {
		Data publicPriceCatalog `json:"data"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &payload))
	require.Equal(t, 1, source.calls)
	require.Equal(t, "USD", payload.Data.Currency)
	require.Equal(t, "per_million_tokens", payload.Data.Unit)
	require.Equal(t, 4.2, *payload.Data.Models[0].Tiers[0].Input)
	require.Equal(t, 21.0, *payload.Data.Models[0].Tiers[0].Output)
	require.Equal(t, 0.42, *payload.Data.Models[0].Tiers[0].CacheRead)
	require.Nil(t, payload.Data.Models[0].Tiers[0].CacheWrite12h)
	require.NotContains(t, w.Body.String(), "PRIVATE_DO_NOT_PUBLISH")
	require.NotContains(t, w.Body.String(), "official_pricing")
	require.Contains(t, w.Header().Get("Cache-Control"), "public")
}
func TestPublicPricingRejectsNonPublicOrConditionalGroup(t *testing.T) {
	base := service.Group{ID: 2, Platform: service.PlatformAnthropic, SubscriptionType: "standard", Status: service.StatusActive, RateMultiplier: 1}
	variants := []service.Group{base, base, base, base, base, base}
	variants[0].IsExclusive = true
	variants[1].SubscriptionType = "subscription"
	variants[2].Status = "disabled"
	variants[3].PeakRateEnabled = true
	variants[4].Platform = "openai"
	variants[5].RateMultiplier = math.NaN()
	for _, group := range variants {
		source := &quoteScheduleStub{schedule: sampleQuoteSchedule()}
		h := &PublicPricingHandler{groups: quoteGroupStub{&group}, billing: source, groupID: 2, models: []string{"claude-sonnet-5-5"}}
		w := httptest.NewRecorder()
		quoteRouter(h).ServeHTTP(w, httptest.NewRequest("GET", "/quote", nil))
		require.Equal(t, 503, w.Code)
		require.Zero(t, source.calls)
		require.Equal(t, "no-store", w.Header().Get("Cache-Control"))
	}
}
func TestPublicPricingTierCompletenessAndNullZero(t *testing.T) {
	s := sampleQuoteSchedule()
	s.Tiers[0].CacheRead = quoteNumber(0)
	model, err := publicPricingModel("claude-test", s, 1)
	require.NoError(t, err)
	require.NotNil(t, model.Tiers[0].CacheRead)
	require.Zero(t, *model.Tiers[0].CacheRead)
	require.Nil(t, model.Tiers[0].CacheWrite1h)
	end := 200000
	s = sampleQuoteSchedule()
	s.Tiers[0].MaxTokens = &end
	s.Tiers = append(s.Tiers, service.ContextPricingTier{MinTokens: 200000, Input: quoteNumber(0.000006), Output: quoteNumber(0.0000225)})
	model, err = publicPricingModel("claude-test", s, 1)
	require.NoError(t, err)
	require.Len(t, model.Tiers, 2)
	require.Equal(t, 6.0, *model.Tiers[1].Input)
	s.Tiers[1].MinTokens = 200001
	_, err = publicPricingModel("claude-test", s, 1)
	require.Error(t, err)
	s = sampleQuoteSchedule()
	s.TimePricing = &service.TimePricingSchedule{Timezone: "UTC"}
	_, err = publicPricingModel("claude-test", s, 1)
	require.Error(t, err)
	s = sampleQuoteSchedule()
	s.Tiers[0].Output = nil
	_, err = publicPricingModel("claude-test", s, 1)
	require.Error(t, err)
	_, err = publicPricePerMillion(quoteNumber(math.Inf(1)), 1)
	require.Error(t, err)
	tiny, tinyErr := publicPricePerMillion(quoteNumber(1e-30), 1)
	require.NoError(t, tinyErr)
	require.Greater(t, *tiny, 0.0)
	large, largeErr := publicPricePerMillion(quoteNumber(1e290), 1)
	require.NoError(t, largeErr)
	require.False(t, math.IsInf(*large, 0))
	_, err = publicPricePerMillion(quoteNumber(-1), 1)
	require.Error(t, err)
}
func TestPublicPricingCannotSelectAnotherGroupViaQuery(t *testing.T) {
	h := &PublicPricingHandler{}
	r := quoteRouter(h)
	for _, url := range []string{"/quote?group_id=999", "/quote?model=private-model"} {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest("GET", url, nil))
		require.Equal(t, 400, w.Code)
	}
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest("GET", "/quote", nil))
	require.Equal(t, 503, w.Code)
}

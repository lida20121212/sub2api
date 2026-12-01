//go:build unit

package handler

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/Wei-Shaw/sub2api/internal/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestAcquisitionRangeUsesCalendarDaysAcrossDST(t *testing.T) {
	now := time.Date(2026, 11, 30, 12, 0, 0, 0, time.UTC)
	start, end, zone, err := acquisitionRange("2026-11-01", "2026-11-01", "America/Los_Angeles", now)
	require.NoError(t, err)
	require.Equal(t, "America/Los_Angeles", zone)
	require.Equal(t, 25*time.Hour, end.Sub(start))
	for _, tc := range [][3]string{{"2026-02-30", "2026-03-01", "UTC"}, {"2026-11-02", "2026-11-01", "UTC"}, {"2026-01-01", "2026-11-30", "UTC"}, {"2026-12-01", "2026-12-01", "UTC"}, {"2026-11-01", "2026-11-01", "bad/timezone"}} {
		_, _, _, err := acquisitionRange(tc[0], tc[1], tc[2], now)
		require.Error(t, err)
	}
}
func TestAcquisitionRejectsWrongOriginsAndHonorsDNTBeforeDatabase(t *testing.T) {
	gin.SetMode(gin.TestMode)
	t.Setenv("ACQUISITION_SITE_ORIGIN", "https://qiaoluapi.com")
	handler := NewAcquisitionHandler(service.NewAcquisitionService(nil))
	router := gin.New()
	router.POST("/visit", handler.Visit)
	for _, tc := range []struct {
		origin, dnt, body string
		want              int
	}{{"https://evil.test", "", `{}`, 403}, {"", "", `{}`, 403}, {"https://qiaoluapi.com", "1", `{}`, 204}, {"https://qiaoluapi.com", "", strings.Repeat("x", 3000), 400}, {"https://qiaoluapi.com", "", `{"token":"bad","source":"google_organic","landing_page":"/"}`, 400}} {
		request := httptest.NewRequest(http.MethodPost, "/visit", strings.NewReader(tc.body))
		request.Header.Set("Content-Type", "application/json")
		request.Header.Set("Origin", tc.origin)
		request.Header.Set("DNT", tc.dnt)
		response := httptest.NewRecorder()
		router.ServeHTTP(response, request)
		require.Equal(t, tc.want, response.Code)
	}
}

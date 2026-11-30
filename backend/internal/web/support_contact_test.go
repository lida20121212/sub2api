//go:build embed && unit

package web

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/Wei-Shaw/sub2api/internal/config"
	"github.com/Wei-Shaw/sub2api/internal/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

type supportContactSettingsRepo struct{ service.SettingRepository }

func (supportContactSettingsRepo) GetMultiple(_ context.Context, keys []string) (map[string]string, error) {
	values := map[string]string{}
	for _, key := range keys {
		if key == service.SettingKeyContactInfo {
			values[key] = "private-html-unit-contact"
		}
	}
	return values, nil
}

func TestAnonymousHTMLDoesNotDiscloseSupportContact(t *testing.T) {
	settings := service.NewSettingService(supportContactSettingsRepo{}, &config.Config{})
	server := &FrontendServer{settings: settings, cache: NewHTMLCache(), baseHTML: []byte("<html><head><title>Test</title></head><body></body></html>")}
	for i := 0; i < 2; i++ {
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(http.MethodGet, "/", nil)
		server.serveIndexHTML(c)
		require.Equal(t, http.StatusOK, w.Code)
		require.Contains(t, w.Body.String(), "window.__APP_CONFIG__=")
		require.Contains(t, w.Body.String(), `"contact_info":""`)
		require.NotContains(t, w.Body.String(), "private-html-unit-contact")
	}
}

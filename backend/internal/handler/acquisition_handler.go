package handler

import (
	"context"
	"errors"
	"net/http"
	"sync/atomic"
	"time"

	"github.com/Wei-Shaw/sub2api/internal/pkg/response"
	"github.com/Wei-Shaw/sub2api/internal/service"
	"github.com/gin-gonic/gin"
)

type AcquisitionHandler struct {
	service    *service.AcquisitionService
	pruneAfter atomic.Int64
}

func NewAcquisitionHandler(s *service.AcquisitionService) *AcquisitionHandler {
	return &AcquisitionHandler{service: s}
}
func (h *AcquisitionHandler) ingest(c *gin.Context, click bool) {
	c.Header("Cache-Control", "no-store")
	if !h.service.AllowsOrigin(c.GetHeader("Origin")) {
		response.Error(c, http.StatusForbidden, "Acquisition origin is not allowed")
		return
	}
	if c.GetHeader("DNT") == "1" {
		c.Status(http.StatusNoContent)
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 2048)
	var req struct {
		Token       string `json:"token"`
		Source      string `json:"source"`
		LandingPage string `json:"landing_page"`
		Position    string `json:"position"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "Invalid acquisition event")
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 2*time.Second)
	defer cancel()
	var err error
	if click {
		err = h.service.RecordClick(ctx, req.Token, req.Position)
	} else {
		err = h.service.RecordVisit(ctx, req.Token, req.Source, req.LandingPage)
	}
	if errors.Is(err, service.ErrAcquisitionInput) {
		response.BadRequest(c, "Invalid acquisition event")
		return
	}
	if err != nil {
		response.Error(c, http.StatusServiceUnavailable, "Acquisition event unavailable")
		return
	}
	// Maintenance is bounded and at most once/hour per process; errors do not
	// affect signup, checkout, or the already recorded event.
	now := time.Now().Unix()
	prior := h.pruneAfter.Load()
	if !click && now >= prior && h.pruneAfter.CompareAndSwap(prior, now+3600) {
		_ = h.service.Prune(ctx)
	}
	response.Success(c, gin.H{"recorded": true})
}
func (h *AcquisitionHandler) Visit(c *gin.Context) { h.ingest(c, false) }
func (h *AcquisitionHandler) Click(c *gin.Context) { h.ingest(c, true) }

func acquisitionRange(startDate, endDate, zone string, now time.Time) (time.Time, time.Time, string, error) {
	if zone == "" {
		zone = "UTC"
	}
	loc, err := time.LoadLocation(zone)
	if err != nil {
		return time.Time{}, time.Time{}, "", service.ErrAcquisitionInput
	}
	today := time.Date(now.In(loc).Year(), now.In(loc).Month(), now.In(loc).Day(), 0, 0, 0, 0, loc)
	start := today.AddDate(0, 0, -29)
	endDay := today
	if startDate != "" {
		start, err = time.ParseInLocation("2006-01-02", startDate, loc)
		if err != nil {
			return time.Time{}, time.Time{}, "", service.ErrAcquisitionInput
		}
	}
	if endDate != "" {
		endDay, err = time.ParseInLocation("2006-01-02", endDate, loc)
		if err != nil {
			return time.Time{}, time.Time{}, "", service.ErrAcquisitionInput
		}
	}
	end := endDay.AddDate(0, 0, 1)
	if start.After(endDay) || end.After(start.AddDate(0, 0, 93)) || endDay.After(today) {
		return time.Time{}, time.Time{}, "", service.ErrAcquisitionInput
	}
	return start, end, zone, nil
}
func (h *AcquisitionHandler) Stats(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	c.Header("Vary", "Authorization")
	start, end, zone, err := acquisitionRange(c.Query("start_date"), c.Query("end_date"), c.Query("timezone"), time.Now())
	if err != nil {
		response.BadRequest(c, "Use valid dates, an IANA timezone, and a range of at most 93 days ending today or earlier")
		return
	}
	report, err := h.service.Report(c.Request.Context(), start, end, zone)
	if err != nil {
		response.InternalError(c, "Unable to load acquisition statistics")
		return
	}
	response.Success(c, report)
}

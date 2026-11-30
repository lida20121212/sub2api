package handler

import (
	"github.com/Wei-Shaw/sub2api/internal/pkg/response"
	"github.com/Wei-Shaw/sub2api/internal/server/middleware"
	"github.com/Wei-Shaw/sub2api/internal/service"
	"github.com/gin-gonic/gin"
)

// SupportContact returns private contact details only after a real balance
// recharge has completed for the JWT subject. It must never enter shared caches.
func (h *PaymentHandler) SupportContact(settings *service.SettingService) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("Cache-Control", "private, no-store")
		c.Header("Vary", "Authorization")
		subject, ok := middleware.GetAuthSubjectFromContext(c)
		if !ok {
			response.Unauthorized(c, "User not authenticated")
			return
		}
		eligible, err := h.paymentService.HasCompletedBalanceRecharge(c.Request.Context(), subject.UserID)
		if err != nil {
			response.ErrorFrom(c, err)
			return
		}
		contact := ""
		if eligible {
			contact, err = settings.GetSupportContact(c.Request.Context())
			if err != nil {
				response.ErrorFrom(c, err)
				return
			}
		}
		response.Success(c, gin.H{"eligible": eligible, "contact_info": contact})
	}
}

"""Constants for the SonosPulse integration."""

DOMAIN = "sonospulse"
DEFAULT_HOST = "127.0.0.1"  # Home Assistant and the add-on both use the host network on HAOS
DEFAULT_PORT = 8077

SERVICE_SLEEP_TIMER = "sleep_timer"
SERVICE_CANCEL_SLEEP_TIMER = "cancel_sleep_timer"
SERVICE_PLAY_FAVORITE = "play_favorite"
SERVICE_APPLY_SCENE = "apply_scene"
SERVICE_PLAY_SEARCH = "play_search"  # 2.21

ATTR_MINUTES = "minutes"
ATTR_FADE_MINUTES = "fade_minutes"
ATTR_FAVORITE = "favorite"
ATTR_SCENE = "scene"
ATTR_QUERY = "query"
ATTR_KIND = "kind"
ATTR_SHUFFLE = "shuffle"
SEARCH_KINDS = ["song", "album", "playlist", "artist"]

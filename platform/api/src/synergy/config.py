"""Settings, read from environment variables or the .env file in the platform folder."""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

ENV_FILE = Path(__file__).resolve().parents[3] / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ENV_FILE, extra="ignore")

    # Production is the default, so a forgotten setting can't switch the safety checks off.
    environment: Literal["development", "production"] = "production"
    base_url: str = "http://localhost:5173"
    database_url: SecretStr
    secret_key: SecretStr
    discord_client_id: str = ""
    discord_client_secret: SecretStr = SecretStr("")
    admin_discord_ids: str = ""
    riot_api_key: SecretStr = SecretStr("")
    starting_group: str = ""
    starting_riot_ids: str = ""
    # This season's newest ranked games to learn champions from. 0 switches collecting off.
    draft_games: int = 50_000
    # Where they are read: SG2 (SEA), KR, EUW1, NA1. Each keeps an equal share.
    draft_regions: str = "SG2,KR,EUW1,NA1"
    # Reads professional games from Leaguepedia once a week.
    pro_data: bool = True
    # Reads how champions do on the Chinese super server, from Tencent's public champion page.
    china_data: bool = True
    # What players write on Reddit, through its official API. Off without all three.
    reddit_client_id: str = ""
    reddit_client_secret: SecretStr = SecretStr("")
    reddit_user: str = ""  # the Reddit account that owns the app. Reddit wants it in each request
    # Besides these, the subreddit of each champion in a question, such as KhaZixMains.
    reddit_subreddits: str = "summonerschool,leagueoflegends,Jungle_Mains,ADCMains,supportlol"
    # Popular builds from Mobalytics. Private use only. Off without a key.
    mobalytics_key: SecretStr = SecretStr("")
    # The match assistant's chat, answered by Ollama on this server. Off without a model.
    assistant_model: str = ""
    assistant_ram_gb: float = 9  # Docker Compose holds Ollama to it
    assistant_stays_loaded: bool = True  # otherwise it leaves memory after half an hour
    ollama_url: str = "http://127.0.0.1:11434"

    @property
    def is_production(self) -> bool:
        return self.environment == "production"

    @property
    def admins(self) -> set[str]:
        return {x.strip() for x in self.admin_discord_ids.split(",") if x.strip()}

    @property
    def discord_redirect_url(self) -> str:
        return f"{self.base_url}/api/auth/discord/callback"

    @property
    def psycopg_url(self) -> str:
        """The same database, as psycopg and the job queue spell it."""
        return self.database_url.get_secret_value().replace(
            "postgresql+psycopg://", "postgresql://"
        )

    @model_validator(mode="after")
    def check(self) -> Settings:
        self.base_url = self.base_url.rstrip("/")
        if len(self.secret_key.get_secret_value()) < 32:
            raise ValueError("SECRET_KEY must be at least 32 characters")
        self.assistant_model = self.assistant_model.strip()
        if self.assistant_model.endswith("cloud"):
            raise ValueError("ASSISTANT_MODEL must run on this server, not in Ollama's cloud")
        if self.is_production:
            if not self.base_url.startswith("https://"):
                raise ValueError("BASE_URL must start with https:// in production")
            if not self.discord_client_id or not self.discord_client_secret.get_secret_value():
                raise ValueError("Discord sign-in must be configured in production")
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()

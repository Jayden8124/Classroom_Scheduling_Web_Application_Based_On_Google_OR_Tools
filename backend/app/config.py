from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8")

    # Database
    database_url: str = "postgresql://scheduler:scheduler_password@localhost:5432/course_scheduler"

    # JWT
    secret_key: str = "change-this-secret-key-in-production-must-be-long-enough"
    algorithm: str = "HS256"
    access_token_expire_minutes: int = 15
    refresh_token_expire_days: int = 7

    # Password Reset
    reset_token_expire_minutes: int = 60

    # CORS
    frontend_url: str = "http://localhost:3000"

    # File Upload
    upload_dir: str = "uploads"
    max_file_size_mb: int = 10


settings = Settings()

from dataclasses import dataclass, field
from typing import Optional, Set
import os


@dataclass
class AppConfig:
    # Paths
    project_root: str
    data_dir: str
    courses_file: str
    rooms_file: str

    # Loader behavior
    interactive_exclusions: bool = True
    exclude_course_codes: Set[str] = field(default_factory=set)

    # Time-only activity IDs (need time slot but no room)
    time_only_activity_ids: Set[str] = field(default_factory=set)

    # Solver behavior
    max_time_in_seconds: float = 600.0
    num_search_workers: int = 10
    log_search_progress: bool = True
    relative_gap_limit: float = 0.03

    # Objective weights (default / balanced profile).
    # Priority order:
    #   1. cross_teaching  — cross-taught sections must share the same day
    #   2. split_same_day  — sub-sessions of a split component stay on one day
    #   3. same_room       — same course/type uses a consistent room across sections
    #   4. day_balance     — activities spread evenly across the week
    #   1. cohort_clash    — required courses for same cohort must not overlap (soft)
    #   2. cross_teaching  — cross-taught sections prefer same day
    #   3. split_same_day  — split components prefer same day
    #   4. same_room       — same course uses same room across sections
    #   5. day_balance     — activities spread across the week
    #   6. day_compact     — compact schedule within each day (minimise intra-day gaps)
    #   7. teacher_idle    — minimise teacher idle gaps per day
    #   8. over_capacity   — soft penalty for overflow (mild; hard cap removed)
    #      room_balance    — even room utilisation (low when not chosen as objective)
    #   -  capacity_waste  — tiebreaker only
    # Normalized weights — calibrated so that (weight × typical_raw) reflects
    # the intended priority order.  BoolVar constraints (S1-S3) have raw ~2-5,
    # while span-based constraints (S6-S7) have raw ~50-150, so their weights
    # are scaled down accordingly.
    weight_cohort_clash: int = 500     # Rank 1  — highest; required courses must not overlap
    weight_cross_teaching: int = 200   # Rank 2  — cross-taught sections prefer same day
    weight_split_same_day: int = 150   # Rank 3  — split components prefer same day
    weight_same_room: int = 100        # Rank 4  — same course uses same room across sections
    weight_day_balance: int = 60       # Rank 5  — activities spread across the week
    weight_day_compact: int = 8        # Rank 6  — compact schedule within each day (raw ~75)
    weight_teacher_idle: int = 1       # Rank 7  — minimise teacher idle gaps per day (raw ~3400)
    weight_over_capacity: int = 3       # Rank 8  — consolidated term (raw ~139), mild overflow acceptable
    weight_room_balance: int = 10      # Rank 9  — low when not chosen as objective
    weight_room_balance_primary: int = 300  # Used when objective="room_balance" → boost to dominate
    weight_capacity_waste: int = 1     # Tiebreaker — avoid over-sized rooms

    # Soft capacity overflow threshold
    # Rooms where overflow > max(abs_limit, floor(capacity * ratio)) receive a 2× penalty.
    # (Previously this was a hard-forbid at 15%; now fully soft at 10%.)
    capacity_soft_overflow_abs: int = 10
    capacity_soft_overflow_ratio: float = 0.10
    # Soft penalty normalisation scale.
    # Lower value = less influence on objective from waste/overflow coefficients.
    # At scale=10, a 50% waste room gets coeff=5 instead of 50.
    capacity_penalty_scale: int = 10

    # Optional test flags
    enable_room_sampling_in_main: bool = False
    sampled_room_count: int = 20
    sampled_room_seed: int = 42


class ConfigSingleton:
    _instance: Optional[AppConfig] = None

    @classmethod
    def get(cls) -> AppConfig:
        if cls._instance is None:
            project_root = os.path.abspath(
                os.path.join(os.path.dirname(__file__), "..")
            )
            data_dir = os.path.join(project_root, "data")
            cls._instance = AppConfig(
                project_root=project_root,
                data_dir=data_dir,
                courses_file="Comsci_Test.csv",
                rooms_file="Room.csv",
            )
        return cls._instance

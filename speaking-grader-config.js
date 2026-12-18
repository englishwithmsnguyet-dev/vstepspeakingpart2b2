// ============================================================================
// CẤU HÌNH CHẤM ĐIỂM AI — SPEAKING PART 02 (B2 LEVEL) — TRỢ LÝ MISS NGUYỆT
// Dùng chung hạ tầng Supabase Edge Function `swift-worker` & Trang duyệt bài GV
// Dải test_id riêng cho Part 02 B2: 951..999 (không trùng Mock 1..299, Part 1 301..899 hay Part 2 B1 901..949)
// ============================================================================
window.VSTEP_SPEAKING_GRADER_CONFIG = {
  url: "https://fgovkepicbypvjvpcvvh.supabase.co",
  anonKey: "sb_publishable_J7qL3xx5El3vdZSANHz2tw_8olX8ejq",
  edgeFunctionName: "swift-worker",
  targetLevel: "B2",
  siteLabel: "Speaking Part 02 (B2)",
  testIdMin: 951,
  testIdMax: 999,
  part2QuotaRangeMin: 901,
  part2QuotaRangeMax: 999,
  dailyLimit: 2,
  releaseDelayHours: 4,
  teacherPageUrl: "https://englishwithmsnguyet-dev.github.io/vstepspeakingmocktests/teacher-grading.html"
};

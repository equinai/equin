-- singularity:snapshot id=003a6d84-7e6e-4d9b-88b6-aa57b0079549 parents=552a7dce-8d37-4cde-bdb1-98121c74213d
-- singularity:supersedes 2d3085b7
-- singularity:supersedes 2d3085b7 <- 1abc29d0
-- singularity:phase expand
ALTER TABLE "flashcards_memory" DROP CONSTRAINT "flashcards_memory_last_missed_round_id_flashcards_rounds_id_fk";
DROP INDEX "flashcards_memory_missed_round_idx";
-- singularity:phase contract
ALTER TABLE "flashcards_memory" DROP COLUMN "last_missed_round_id";
-- singularity:claims

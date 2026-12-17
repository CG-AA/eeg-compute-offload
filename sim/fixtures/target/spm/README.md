# Real SPM25 DCM files (criterion T4)

Drop real SPM25 `DCM_*.mat` files from the paper's spectral DCM fits here. They are git-ignored.

`tests/acceptance/target/t4-spm-files.test.ts` loads each file with `target.loadSpmMat`, recomputes SPM's prediction with `target.extras.spmPredict`, and compares it with the stored fit `DCM.Hc{1}` (relative error at most 1e-6, provisional: plan risk R3).

Without a file the test is skipped and says that equality with SPM25 is **unverified**.

Supported: MAT v5 (`save(..., '-v6')`, SPM's default, or `'-v7'`). A v7.3 (HDF5) file is refused; in MATLAB load it and save it again with `save(name, 'DCM', '-v7')`.

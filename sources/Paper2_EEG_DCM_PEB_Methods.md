# From EEG to DCM, group PEB and diagnosis prediction

| Field | Value |
|---|---|
| Study | TDBRAIN Paper 2 K4 R3, fixed four-region H1 model |
| Source | [Expanded methods poster, PDF revision 1](https://chatgpt.com/library?file_id=libfile_8b127bb316248191a49d97e4fe9ad2d5&account_id=personal), 27 November 2026 |
| Software | SPM25 for spectral dynamic causal modelling (DCM) and parametric empirical Bayes (PEB) |
| Recordings | 610 resting-state EEG recordings, 318 eyes closed (EC) and 292 eyes open (EO) |
| Participants | 323 people, 158 healthy controls (HC) and 165 with major depressive disorder (MDD) |
| Independent unit | Recording for first-level DCM. Participant for group PEB and diagnosis prediction. |

## Data dependencies

```mermaid
flowchart TD
    Obs["01 · Observed cross-spectra"] --> DCM["02 · Recording DCM fit"]
    ROI["Paper 1 · Frozen cortical supports"] --> DCM
    DCM --> Sub["03B · Participant posterior"]
    Sub --> Group["03C–D · Adjusted group contrast"]
    Sub --> CV["04 · Held-out diagnosis prediction"]
```

The group branch takes participant means and covariances into PEB, Bayesian model reduction (BMR), and Bayesian model averaging (BMA). The prediction branch uses participant posterior means as its 12 DCM features. Its classifier is trained and tuned in nested cross-validation. The three cross-row handoffs are **01D → 02D**, **02D → 03A**, and **03B → 04A**.

## 01 · Build the spectral observation

**Unit of processing** — One EC or EO recording at a time.

| Panel ID | Object and axis order | Poster illustration |
|---|---|---|
| 01A | $V$, preprocessed EEG in µV, 26 channels × time samples | Six example traces from one retained epoch, with vertical offsets |
| 01B | $E$, channel × sample × epoch, shape $26 \times 500 \times N_e$ | Heatmaps of successive epochs. The EC exemplar has $N_e=26$. |
| 01C | $U$, channel × mode, $26 \times 8$. $Z_e$, mode × sample, $8 \times 500$. | Projection matrix and example projected epoch |
| 01D | $Y$, complex cross-spectral density (CSD), frequency × mode × mode, $42 \times 8 \times 8$ | Magnitude slices at 4, 10, 22 and 45 Hz. The fitted data retain complex values. |

### 01A → 01B · Segment and screen

Average-reference the EEG, filter to 1–48 Hz, and resample to 125 Hz. Slice each 4 s epoch using zero-based, half-open sample indices:

$$
E_e=V[:,\,500e:500(e+1)].
$$

Keep the epoch when both conditions hold across all channels $c$ and adjacent samples $t$:

$$
\max_c \operatorname{pp}(E_{e,c})\le 1000\,\mu\mathrm{V},
\qquad
\max_{c,t}|E_{e,c,t+1}-E_{e,c,t}|\le 50\,\mu\mathrm{V}.
$$

Here $\operatorname{pp}$ is peak-to-peak voltage within an epoch.

### 01B → 01C · Project onto eight sensor modes

SPM constructs $U$ from the distributed imaging (IMG) lead fields. Project EEG using $Z_e=U^\top E_e$. The epoch-sized example multiplies $(8\times26)(26\times500)$ to obtain $8\times500$. Spectral estimation applies the same projection to windows within retained epochs.

### 01C → 01D · Estimate complex cross-spectral density

Fit an order-eight multivariate autoregressive model per window. In the SPM coefficient convention,

$$
z=e^{-i2\pi f/f_s},\quad f_s=125\,\mathrm{Hz},\qquad
A(f)=I+A_1z+\cdots+A_8z^8,
$$

$$
S(f)=A(f)^{-1}\Sigma_\epsilon A(f)^{-\mathrm H}.
$$

$\Sigma_\epsilon$ is the innovation covariance and $-\mathrm H$ denotes the conjugate transpose of the inverse. Average across epochs for each window position, then retain the principal window component by rank-one SVD. The resulting $Y$ stacks $S_{\mathrm{obs}}(f)$ for integer frequencies 4–45 Hz. **01D feeds 02D** as the observed input to the DCM likelihood.

## 02 · Invert one spectral DCM per recording

| Panel ID | Object | Poster illustration |
|---|---|---|
| 02A | Four frozen Paper 1 cortical supports | Numbered anatomical views and exact support vertex counts |
| 02B | H1 canonical microcircuit (CMC), 32 latent states and fixed directed link masks | Four-node connection graph and target × source mask |
| 02C | $J_\ast$, state × state, $32 \times 32$. $T(f)$, transfer from neural innovations to eight sensor modes. $\widehat S(f)$, complex predicted $8 \times 8$ CSD at each bin. | Schematic state responses and Jacobian blocks, plus the forward equations |
| 02D | Fitted CSD and residual, each $42 \times 8 \times 8$. Per-recording posterior and free energy. | Observed and fitted mode-1 power versus frequency, and residual magnitude at 10 Hz |

### 02A → 02B · Instantiate the canonical microcircuit

| Node | Region | Support vertices |
|---|---|---:|
| 1 | Occipital | 32 |
| 2 | Auditory / insula | 105 |
| 3 | Medial temporal | 79 |
| 4 | Precuneus / posterior cingulate cortex (PCC) | 75 |

The IMG model uses a 16 mm support rule and six spatial modes per ROI. Each ROI has eight latent states across four populations: spiny stellate, superficial pyramidal, deep pyramidal and inhibitory interneurons. Stack $x=[x_1^\top\ \cdots\ x_4^\top]^\top$ with $x_k\in\mathbb R^8$. The fixed mask restricts gains as $A_{\mathrm{link}}=M_{\mathrm{H1}}\odot W$. In the pictured H1 topology, forward regional links are $1\to4$, $2\to4$ and $4\to3$. Backward links reverse those directions.

### 02B → 02C · Linearise and propagate

Linearise $\dot x=f(x,u;\theta)$ at the steady state. Apply the delay operator $D$ to obtain $J_\ast=D\,\partial_x f|_\ast$. SPM conditions the eigenspectrum. With $J_{\mathrm{eff}}$ denoting the effective linearised dynamics after conditioning,

$$
T(f)=C(i2\pi fI-J_{\mathrm{eff}})^{-1}B,\qquad
\widehat S(f)=T(f)G_u(f)T(f)^{\mathrm H}+G_e(f).
$$

Here $B$ maps innovations into states, $C$ maps states to the observed sensor modes through the IMG gain and projection, $G_u$ represents neural drive, and $G_e$ represents sensor noise. The $B$ and $C$ in this section are forward-model operators.

### 02C → 02D · Invert against the observed CSD

Use $R=Y-\widehat S(\theta)$ and variational Laplace with prior means and covariances. Update parameters and noise precision to maximise the variational free energy, $q^\star=\arg\max_q\mathcal F(q;Y)$. Save the parameter posterior mean `Ep`, covariance `Cp`, and free energy `F` for each recording.

## 03 · Pool recordings and estimate the diagnosis contrast

| Panel ID | Object and axis order | Poster illustration |
|---|---|---|
| 03A | Recording-level $E_r,C_r$, then 12 selected means $e_r$ and $12 \times 12$ covariance $c_r$ | Full $179 \times 179$ exemplar covariance plus the selected mean vector and covariance block |
| 03B | Participant mean $E_s$ of length 12 and covariance $C_s$ of shape $12 \times 12$ | EC and EO examples feeding one participant posterior |
| 03C | $X$, participant × regressor, $323 \times 7$. $B$, gain × regressor, $12 \times 7$. | Design heatmap and group coefficient heatmap |
| 03D | Reduced-model posterior weights and 12 BMA diagnosis effects with approximate 95% posterior intervals | Example retention masks, model weights and forest plot |

### 02D → 03A · Select the H1 coupling terms

Write $q_r(\theta)\approx\mathcal N(E_r,C_r)$. Use selection matrix $L$ to extract the matching mean and covariance entries:

$$
e_r=LE_r,\qquad c_r=LC_rL^\top.
$$

Six directed ROI links with two gain classes per link give 12 log-gain parameters. $A\{1\}$ and $A\{2\}$ are forward classes. $A\{3\}$ and $A\{4\}$ are backward classes. Within each class the matrix convention is target × source.

### 03A → 03B · Fit an intercept-only PEB within person

For person $s$ and recording $r$, model $\theta_{sr}=\mu_s+\epsilon_{sr}$. Use a design column $[1,1]^\top$ for a participant with both conditions or $[1]$ for one condition. Pool each recording's selected posterior moments and priors to estimate $q_s(\mu_s)\approx\mathcal N(E_s,C_s)$. Emit one posterior per participant.

### 03B → 03C · Fit between-participant PEB

Use the participant posteriors in $\mu_s=BX_s^\top+\eta_s$, where $\eta_s$ is the between-participant random effect. The seven columns of $X$, in order, are intercept, diagnosis, age, age squared, sex code, EO fraction and single-condition status. The two age terms are standardised and the sex and composition covariates are centred.

Code HC as $-0.5$ and MDD as $+0.5$. Their difference is one, so $B_{:,\mathrm{diagnosis}}$ is the adjusted MDD-minus-HC contrast at fixed covariate values.

### 03C → 03D · Reduce and average the group model

BMR evaluates reduced group models by switching group prior variances on or off. BMA uses evidence-based posterior weights $\pi_m\propto\exp(F_m)$, normalised over the retained models for averaging. For the diagnosis coefficient vector, $\bar\beta=\sum_m\pi_m\beta_m$. The highlighted $A\{2\}$ connection from node **4 → 3** has an adjusted log-gain difference of **+0.338**, with approximate 95% posterior interval **[0.191, 0.484]**.

## 04 · Predict diagnosis in held-out participants

| Panel ID | Object | Poster illustration |
|---|---|---|
| 04A | $F$, participant × DCM feature, $323 \times 12$, and $y$, 323 binary labels | Participant feature and label heatmaps |
| 04B | Fold-local scaling, penalty $\lambda$, intercept $b$, weights $w$ and decision threshold | Illustrative nested CV split |
| 04C | $p_{sr}$, held-out MDD score per person and repeat. $\bar p_s$, 323 averaged scores. | Saved out-of-fold probability distributions by diagnosis for DCM means only |
| 04D | Internal ROC AUC and incremental log loss | Baseline, DCM and combined model bars |

### 03B → 04A · Form the prediction features

For each participant take $F_{s,:}=E_s^\top$ and $y_s=\mathbf 1\{\mathrm{MDD}\}$. The 12 columns are pooled log-gain posterior means. The study compares the demographic and recording-composition baseline against DCM and combined feature sets, with additional variants drawing on posterior uncertainty or fit QC.

### 04A → 04B · Fit and tune in nested cross-validation

Use five outer folds repeated ten times, split by participant. Within each outer training split use five inner folds repeated three times for model selection. Estimate scaling from the relevant training rows, $z=(x-\mu_{\mathrm{train}})/\sigma_{\mathrm{train}}$, and fit ridge logistic regression. The poster summarises the objective as $\min_{b,w}\{-\ell(b,w)+\lambda\|w\|_2^2\}$. Select the penalty and decision threshold inside training.

### 04B → 04C · Predict held-out participants

For a participant $s$ in repeat $r$ use their held-out model to compute $p_{sr}=\sigma(b_r+w_r^\top z_s)$ with logistic sigmoid $\sigma$. Average the ten held-out scores to get $\bar p_s$. Binary predictions use the fold-specific thresholds and a vote across repeats. Here $r$ denotes the CV repeat, whereas in section 03 it indexes the recording.

### 04C → 04D · Evaluate and compare

Let $\delta=\bar p_{\mathrm{MDD}}-\bar p_{\mathrm{HC}}$ over MDD–HC score pairs. AUC is $\Pr(\delta>0)+\tfrac12\Pr(\delta=0)$. Incremental log-loss improvement is $\Delta=\mathcal L_{\mathrm{demo}}-\mathcal L_{\mathrm{demo+DCM}}$, with positive values favouring the added DCM features.

| Feature set | Internal out-of-fold ROC AUC |
|---|---:|
| Demographics and recording composition | 0.638 |
| DCM posterior means | 0.584 |
| Demographics, recording composition and DCM means | 0.594 |

Chance AUC is 0.50. Adding DCM means yielded $\Delta=-0.022$ with reported interval $[-0.048,+0.003]$.

## Interpretation and provenance

- The PEB result is an adjusted group association conditional on H1. Failed recovery limits mechanistic interpretation.
- Prediction is exploratory and internally validated. Incremental value beyond the baseline remains unestablished.
- The heatmaps use saved arrays or slices, with panel-specific display scales. The labelled neuronal time responses and Jacobian blocks are schematics. Equations summarise the implemented operations at poster detail.
- [Paper 2 K4 R3 manuscript](https://chatgpt.com/library?file_id=libfile_b6d3d016a8808191bdbac1ed8f74a14b&account_id=personal) records the regional supports, model choices and interpretation. The poster illustrates the archived SPM25 fits, native PEB/BMR/BMA outputs and common-fold validation.


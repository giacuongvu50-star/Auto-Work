/** Shared by intent extraction, planning and review so summaries cannot turn guesses into facts. */
export const VIDEO_STORY_GROUNDING_RULES = `故事背景必须有来源：latestFeedback是本次用户原话，userRevisions是按时间先后保存的历史修改原话，taskIntentAndPreference是当前填写的要求；最新明确修改覆盖冲突的旧要求，其他明确要求保留。previouslyConfirmed是较早简报，creativeIntent是模型摘要；摘要新增的内容不能当作用户原话。previous、previousSpeech和script是旧生成产物，其中的故事设定不能仅因出现过就被认定为用户确认。
区分画面事实、用户设定和创作补充。analysis中的具体可见动作与空间关系可作为依据；analysis里推测的时间、动机或人物身份仍是推测。暖色、暗部、侧光不能独自证明清晨或傍晚；开门后走到巷子里支持从屋内走向巷子，不证明上班、下班、晚归或目的地。是否为人物自己的家也不能只凭一扇门确认。保留参考可见的行进方向，不因套入故事而把出门改为回家。
用户只说加台词时，围绕已确认的动作和画面拟一句自然短句；时间、目的地、职业、迟到/加班等个人经历没有明确依据时保持中性，不用常见Vlog模板补齐。用户明确要求虚构故事或指定这些背景时可以创作，但不能冒充参考事实或用户真实经历。用于照明和运镜的制作建议可标明为建议，不能由此推导故事背景。
“其他不变”保留有依据的细节，不要求延续旧稿中无依据或已被否定的设定。背景纠正应同步落实到台词、镜头标题、画面、prompt、continuity、understanding与match；只改画面时保留有依据的原台词。没有背景不妨碍完成中性的出门镜头，无需强迫用户先选早晚或上/下班。`;

# 工作区的设计判断与研究依据

评审界面方案时，用研究确定需要观察的问题，并用[交互验收](verification.md)核对 OmniFlow 中的实际表现。

[交互设计手册](../interaction-design-handbook.md) · [工作区实施入口](../workspace-layout-implementation.md)

## 设计判断

评审交互方案时，应检查修改步骤、隐藏依赖、对象可见性和布局稳定性。画布、列表与编辑器应围绕同一对象联动，避免用户在多个入口重复识别对象。[R1][R3][R4]

侧栏位置、显示容量和折叠阈值通过实际任务对照评估。

联动视图用于让用户在画布、对象列表和属性中识别同一对象。左侧用于查找、右侧用于编辑，这一分工需要通过对象定位、数量编辑、交付结果阅读和视野恢复四个任务核对。分层验证先确认任务及数据，再检查交互。诊断设计从具体结果问题定位到相关条件。

## 参考文献

- **[R1]** Green, T. R. G.; Petre, M. (1996). *Usability Analysis of Visual Programming Environments: a ‘Cognitive Dimensions’ Framework*. Journal of Visual Languages & Computing, 7(2), 131–174。[原文](https://web.engr.oregonstate.edu/~burnett/CS589and584/CS589-papers/CogDimsPaper.pdf)。
- **[R2]** Munzner, T. (2009). *A Nested Model for Visualization Design and Validation*. IEEE TVCG, 15(6), 921–928。[作者页](https://www.cs.ubc.ca/labs/imager/tr/2009/NestedModel/)。
- **[R3]** Sedlmair, M.; Frank, A.; Munzner, T.; Butz, A. (2012). *RelEx: Visualization for Actively Changing Overlay Network Specifications*. IEEE TVCG, 18(12), 2729–2738。[论文与演示](https://www.cs.ubc.ca/labs/imager/tr/2012/RelEx/)。
- **[R4]** Archambault, D.; Purchase, H. C. *Mental Map Preservation Helps User Orientation in Dynamic Graphs*. GD 2012，论文集 2013，475–486。[机构存档](https://eprints.gla.ac.uk/78675/)。
- **[R5]** Yoghourdjian, V.; Yang, Y.; Dwyer, T.; Lawrence, L.; Wybrow, M.; Marriott, K. *Scalability of Network Visualisation from a Cognitive Load Perspective*. InfoVis 2020 / IEEE TVCG 27(2), 1677–1687 (2021)。[作者预印本](https://arxiv.org/abs/2008.07944)。
- **[R6]** Saket, B.; Simonetto, P.; Kobourov, S.; Börner, K. (2014). *Node, Node-Link, and Node-Link-Group Diagrams: An Evaluation*. IEEE TVCG, 20(12), 2231–2240。[原文](https://cns.iu.edu/docs/publications/2014-saket-ieee.pdf)。
- **[R7]** Myers, B. A.; Kosbie, D. S. (1996). *Reusable Hierarchical Command Objects*. CHI ’96, 260–267。[原文](https://www.cs.cmu.edu/~amulet/papers/myers-kosbie-command-objects-undo.pdf)。
- **[R8]** Ko, A. J.; Myers, B. A. (2009). *Finding Causes of Program Output with the Java Whyline*. CHI ’09, 1569–1578。[原文](https://faculty.washington.edu/ajko/papers/Ko2009JavaWhylineUI.pdf)。
- **[B1]** Munzner, T. (2014). *Visualization Analysis and Design*. CRC Press。重点第 2–4、9、11–14 章。[作者网站、课程与讲义](https://www.cs.ubc.ca/~tmm/vadbook/)。
